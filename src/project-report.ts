// The readable report of one project. It follows the format of the public test
// reports (reports/FORMAT.md in code-assist-packs). Free of the compiler.
import fs from "node:fs";
import path from "node:path";
import type { Evaluation, Finding, Outcome, Report } from "./model";
import { rules, type Pack } from "./pack";
import type { Omitted } from "./workspace";

const NAMES: Record<Outcome, string> = {
  violation: "Failed",
  pass: "Passed",
  unknown: "Open",
  inapplicable: "Not applicable",
};
const ORDER = Object.keys(NAMES) as Outcome[];
const HEADER = "| " + ORDER.map((x) => NAMES[x]).join(" | ") + " |";
// Longer lists are only in the list of checks.
const OPEN_ROWS = 300;
const PLACES = 50;
export const REPORT_FOLDER = ".code-assist/report";
export const REPORT_PAGE = "report.md";
export const REPORT_LIST = "checks.csv";

// The recorded reasons name one value or call each. These groups say in plain
// words what they have in common. The first match counts.
const CAUSES: [RegExp, string, string][] = [
  [
    /^Syntax error/,
    "A file cannot be parsed",
    "Correct the syntax error, then the checks can run.",
  ],
  [
    /configuration|layout|settings/i,
    "The configuration cannot be read",
    "A function, a condition or a variable builds it, so the final values are not in the source.",
  ],
  [
    /surrounding test/,
    "The code belongs to a test of the failure",
    "The test expects an error there, or it replaces the checked code.",
  ],
  [
    /condition decides|compatibility check|is guarded|^Conditional |may not run/,
    "A condition decides whether the code runs",
    "The condition concerns the same values as the code or the environment, so the code may never run in the way that would fail.",
  ],
  [
    /argument|^Cannot verify|value|property|options|payload|implicit key|spread|token/i,
    "A value is not visible in the source",
    "It is only known when the program runs, or it comes from a place that Code Assist does not follow.",
  ],
  [
    /invocation|callable|call to|callback|callee|dispatch/i,
    "A call cannot be followed",
    "The function is passed around, chosen when the program runs or written in a form that Code Assist does not follow.",
  ],
  [
    /view|JSX|markup|rendered|element|slot/i,
    "The rendered output cannot be read",
    "It comes from other components or from a condition.",
  ],
  [
    /entry|export|result|return|flow|contract|marker/i,
    "An export or a result cannot be read",
    "Another function builds it, or it depends on a condition.",
  ],
];
const OTHER = [
  "The source does not show the whole picture",
  "Something that the rule depends on is added in a way that Code Assist does not follow. The list has the exact reason.",
] as const;
// Names from the code must not decide the group: an argument of a function
// called `useLayout` is not a layout, and a handler called OPTIONS no option.
const withoutNames = (reason: string) =>
  reason
    .replace(/^(Cannot verify) .*/, "$1")
    .replace(/\b(of|for|whether|guards|member|entry|export) .*/, "$1")
    .split(" ")
    .filter((word, i) => i === 0 || word === "JSX" || /^[a-z]+$/.test(word))
    .join(" ");
export function explainCause(reason: string) {
  const own = withoutNames(reason);
  const hit = CAUSES.find(([pattern]) => pattern.test(own));
  const [title, text] = hit ? [hit[1], hit[2]] : OTHER;
  return { title, text };
}

export type ReportInput = {
  report: Report;
  packs: readonly Pack[];
  project: string;
  version?: string;
  packRelease: string;
  revision?: { commit: string; changed: boolean };
  date: Date;
  sources: number;
  policyFindings: readonly {
    rule: string;
    file: string;
    line: number;
    message: string;
    enforce: string;
  }[];
  left: Omitted;
  // Files in a language that is not checked.
  unread: string[];
  // Dependencies that no pack describes.
  unsupported: string[];
  // Other limits, as full sentences.
  notes: string[];
};

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const number = (n: number) => String(n).replace(/\B(?=(\d{3})+$)/g, ",");
const count = (n: number, one: string, many = one + "s") =>
  number(n) + " " + (n === 1 ? one : many);
// File names and messages must not change the layout of the page.
const text = (s: string) =>
  s
    .replace(/\s+/g, " ")
    .trim()
    .replace(/([\\[\]_*|`])/g, "\\$1")
    .replace(/</g, "&lt;");
const sentence = (s: string) => {
  const line = text(s);
  return line && !/[.!?]$/.test(line) ? line + "." : line;
};
const code = (s: string) =>
  "`" + s.replace(/[`\r\n]/g, " ").replace(/\|/g, "\\|") + "`";
// The page is two folders below the project.
const link = (file: string, line?: number) =>
  "[" +
  text(file) +
  (line ? ":" + line : "") +
  "](../../" +
  file
    .split("/")
    .map((part) =>
      encodeURIComponent(part).replace(
        /[()'*!]/g,
        (c) => "%" + c.charCodeAt(0).toString(16),
      ),
    )
    .join("/") +
  (line ? "#L" + line : "") +
  ")";
const cell = (value: string | number | undefined) => {
  const s = String(value ?? "");
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
};
const fold = (title: string, lines: string[]) => [
  "<details>",
  "<summary>" + title + "</summary>",
  "",
  ...(lines.at(-1) === "" ? lines.slice(0, -1) : lines),
  "",
  "</details>",
  "",
];
const table = (head: string, align: string, rows: string[]) => [
  head,
  align,
  ...rows,
  "",
];
function groups<T>(rows: readonly T[], key: (row: T) => string) {
  const map = new Map<string, T[]>();
  for (const row of rows) {
    const k = key(row);
    const list = map.get(k);
    if (list) list.push(row);
    else map.set(k, [row]);
  }
  return map;
}
type Totals = Record<Outcome, number>;
function tally(rows: readonly Evaluation[]): Totals {
  const totals = { violation: 0, pass: 0, unknown: 0, inapplicable: 0 };
  for (const row of rows) totals[row.outcome]++;
  return totals;
}
const cells = (t: Totals) => ORDER.map((x) => number(t[x])).join(" | ");

const position = (c: { file?: string; line?: number }) =>
  c.file === undefined ? "" : c.file + (c.line ? ":" + c.line : "");
const samePlace = (e: Evaluation) =>
  !e.cause?.file || (e.cause.file === e.file && e.cause.line === e.line);
const reasonText = (e: Evaluation) =>
  e.cause
    ? e.cause.reason + (samePlace(e) ? "" : " (" + position(e.cause) + ")")
    : "";

export function buildProjectReport(input: ReportInput) {
  const { report, packs } = input;
  const byRule = new Map(
    packs.flatMap((pack) =>
      rules(pack).map((rule) => [rule.id, { pack, rule }]),
    ),
  );
  const library = (rule: string) => byRule.get(rule)?.pack.dependency ?? "";
  const checks = [...report.evaluations].sort(
    (a, b) =>
      compare(a.rule, b.rule) ||
      compare(a.file, b.file) ||
      a.line - b.line ||
      compare(a.candidate, b.candidate),
  );
  const totals = tally(checks);
  const open = checks.filter((x) => x.outcome === "unknown");
  const place = (a: Finding, b: Finding) =>
    compare(a.file, b.file) || a.line - b.line;
  const errors = report.findings.filter((x) => !x.advisory).sort(place);
  const warnings = report.findings.filter((x) => x.advisory).sort(place);

  // What the analysis could not read is either an open check or named under
  // "Not covered". Nothing may be left out without a word.
  const spot = (reason?: string, file?: string, line?: number) =>
    JSON.stringify([reason, file ?? null, line ?? null]);
  const listed = new Set(
    open.flatMap((x) => [
      spot(x.cause?.reason, x.cause?.file, x.cause?.line),
      spot(x.cause?.reason, x.file, x.line),
    ]),
  );
  const candidates = new Set(
    checks.map((x) => JSON.stringify([x.scope, x.candidate])),
  );
  // The file itself cannot be read. A gap of a pack can have no rules either: a
  // broken file already accounts for them, but its own file can be read.
  const unreadable = (x: Report["unknown"][number]) =>
    !!x.file && !x.pack && x.rules?.length === 0;
  const broken = groups(report.unknown.filter(unreadable), (x) => x.file!);
  const wide = report.unknown.filter((x) => {
    if (unreadable(x)) return false;
    if (x.stopped) return true;
    // Files that depend on a broken file. The broken file is named itself.
    if (x.affectedFiles) return false;
    if (x.candidate !== undefined)
      return !candidates.has(
        JSON.stringify([x.consumer + "#" + x.pack, x.candidate]),
      );
    return !listed.has(spot(x.reason, x.file, x.line));
  });
  const unbound = (reason: string) =>
    /^No verified release binding for (\S+)/.exec(reason)?.[1];
  const incomplete =
    broken.size +
      wide.length +
      input.left.large.length +
      input.left.compiled.length +
      input.left.excluded.length +
      input.notes.length +
      input.left.packages.length +
      input.unread.length >
      0 || report.bindings.some((b) => b.otherMajor);

  const list =
    [
      "library,rule,outcome,file,line,reason",
      ...checks.map((x) =>
        [
          library(x.rule),
          x.rule,
          NAMES[x.outcome],
          x.file,
          x.line,
          reasonText(x),
        ]
          .map(cell)
          .join(","),
      ),
    ].join("\n") + "\n";

  const out: string[] = [];
  const w = (...lines: string[]) => {
    for (const line of lines) out.push(line);
  };
  const found = [
    ...(errors.length ? [count(errors.length, "error")] : []),
    ...(warnings.length ? [count(warnings.length, "warning")] : []),
  ].join(" and ");
  const policy = input.policyFindings.length;
  const headline = !checks.length
    ? [
        "No rule applied to this project, so this report says nothing about its code.",
      ]
    : [
        found
          ? `Code Assist reports ${found}. Nobody has reviewed ${report.findings.length === 1 ? "it" : "them"} yet.`
          : incomplete || totals.unknown || input.unsupported.length
            ? "Code Assist found no problem in the parts that it could check."
            : policy
              ? "The rules of the libraries found no problem."
              : "Code Assist reports no problems.",
        ...(totals.unknown
          ? [
              `${number(totals.unknown)} of the ${count(checks.length, "check")} stayed open.`,
            ]
          : []),
      ];
  if (policy)
    headline.push(
      `The policy of this project has ${count(policy, "finding")} of its own.`,
    );
  if (broken.size)
    headline.push(
      `${count(broken.size, "file")} could not be read, so ${broken.size === 1 ? "it was" : "they were"} not checked or only in part.`,
    );
  headline.push(
    ...(!checks.length
      ? ['"Not covered" gives the details.']
      : incomplete
        ? ['Parts of the project were not checked, see "Not covered".']
        : input.unsupported.length
          ? ['"Not covered" names the dependencies without rules.']
          : []),
  );
  w(
    "# " + text(input.project),
    "",
    headline.join(" "),
    "",
    "This report names files and lines of your project. Git ignores its folder, so it stays on this computer unless you share it.",
    "",
    "| | |",
    "|---|---|",
    ...(input.revision
      ? [
          `| Commit | ${code(input.revision.commit.slice(0, 12))}${input.revision.changed ? ", with changes that are not committed" : ""} |`,
        ]
      : []),
    `| Checked with | Code Assist${input.version ? " " + text(input.version) : ""}, rule packs ${text(input.packRelease)} |`,
    `| Date | ${input.date.toISOString().slice(0, 16).replace("T", " ")} UTC |`,
    `| Source files | ${number(input.sources)} JavaScript and TypeScript files, not counting type declarations |`,
    "",
  );
  if (checks.length) {
    const meaning: Record<Outcome, string> = {
      violation: "Code Assist found that the code breaks the rule",
      pass: "The code follows the rule",
      unknown:
        "The source does not show enough to decide, so nothing is reported",
      inapplicable:
        "The rule does not concern this place or the installed version",
    };
    w(
      "## Results",
      "",
      `Code Assist made ${count(checks.length, "check")}. A check is one rule applied to one place in the code. A rule can make several checks on one line, for example one per argument.`,
      "",
      ...table("| Outcome | Checks | Meaning |", "|---|---:|---|", [
        ...ORDER.map(
          (x) => `| ${NAMES[x]} | ${number(totals[x])} | ${meaning[x]} |`,
        ),
        `| **Total** | **${number(checks.length)}** | |`,
      ]),
      "An open check is not a pass. There may or may not be a problem at that place.",
      "",
      `Every check is listed with its rule, file, line, outcome and reason in [${REPORT_LIST}](${REPORT_LIST}).`,
      "",
    );
  }
  if (found) {
    w("## Findings", "");
    if (report.findings.length !== totals.violation)
      w(
        `The ${count(totals.violation, "failed check")} led to ${count(report.findings.length, "finding")}, because a check can point to more than one place.`,
        "",
      );
    let index = 0;
    const facts = (x: Finding, severity: string, locations: Finding[]) => {
      const rule = byRule.get(x.rule)?.rule;
      const fix = rule?.fix ?? "";
      const problem =
        fix && x.message.endsWith(fix)
          ? x.message.slice(0, -fix.length)
          : x.message;
      const versions = [...new Set(locations.map((f) => f.version))].sort();
      return {
        table: [
          "| | |",
          "|---|---|",
          `| Rule | ${code(x.rule)} ([source](${x.source})) |`,
          `| Severity | ${severity} |`,
          `| Library | ${code(library(x.rule) || x.pack)} ${text(versions.join(", "))} |`,
          ...(locations.length === 1
            ? [`| Location | ${link(x.file, x.line)} |`]
            : []),
          "| Review | Not reviewed |",
          "",
        ],
        body: [
          "**Problem.** " + sentence(problem.trim().replace(/\.+$/, "")),
          "",
          ...(fix ? ["**Fix.** " + sentence(fix), ""] : []),
        ],
      };
    };
    const also = (x: Finding) =>
      x.related.length
        ? ", see also " + x.related.map((r) => link(r.file, r.line)).join(", ")
        : "";
    for (const x of errors) {
      const f = facts(x, "Error", [x]);
      w(
        `### ${++index}. Error: ${code(x.rule)}`,
        "",
        ...f.table,
        ...f.body,
        ...(x.related.length ? ["**Related.**" + also(x).slice(10), ""] : []),
      );
    }
    const byWarning = [
      ...groups(warnings, (x) =>
        JSON.stringify([x.rule, !!x.unverified, x.message]),
      ).values(),
    ].sort((a, b) => b.length - a.length || compare(a[0].rule, b[0].rule));
    for (const same of byWarning) {
      const [x] = same;
      const reviewed = !byRule.get(x.rule)?.rule.advisory;
      const why = x.assumed
        ? ", because the configuration cannot be read"
        : x.unverified && reviewed
          ? ", because the rule was not reviewed for this version of the library"
          : "";
      const f = facts(x, "Warning" + why, same);
      w(
        `### ${++index}. Warning: ${code(x.rule)}, ${count(same.length, "place")}`,
        "",
        ...f.table,
        ...f.body,
      );
      if (same.length > 1)
        w(
          ...fold(
            same.length > PLACES
              ? `The first ${PLACES} of ${number(same.length)} places`
              : `All ${same.length} places`,
            same
              .slice(0, PLACES)
              .map((f) => "- " + link(f.file, f.line) + also(f)),
          ),
        );
      if (same.length > PLACES)
        w(
          `The other places are in [${REPORT_LIST}](${REPORT_LIST}) under the rule ${code(x.rule)} with the outcome \`Failed\`.`,
          "",
        );
      else if (same.length === 1 && x.related.length)
        w("**Related.**" + also(x).slice(10), "");
    }
  }
  if (input.policyFindings.length) {
    w(
      "## Policy findings",
      "",
      "These come from the rules that this project set in `.code-assist/policy.json`. They are not part of the checks above.",
      "",
      ...fold(
        `All ${count(input.policyFindings.length, "finding")}`,
        table(
          "| Rule | Level | Location | Problem |",
          "|---|---|---|---|",
          input.policyFindings.map(
            (x) =>
              `| ${code(x.rule)} | ${text(x.enforce)} | ${link(x.file, x.line)} | ${sentence(x.message)} |`,
          ),
        ),
      ),
    );
  }
  if (open.length) {
    const byCause = [
      ...groups(open, (x) => explainCause(x.cause?.reason ?? "").title),
    ].sort((a, b) => b[1].length - a[1].length || compare(a[0], b[0]));
    w(
      "## Open checks",
      "",
      "The reasons are the ones that Code Assist recorded during the analysis. Nobody has tested them by hand.",
      "",
      ...table("| Cause | Checks | Explanation |", "|---|---:|---|", [
        ...byCause.map(
          ([title, rows]) =>
            `| ${title} | ${number(rows.length)} | ${explainCause(rows[0].cause?.reason ?? "").text} |`,
        ),
        `| **Total** | **${number(open.length)}** | |`,
      ]),
    );
    const shared = [
      ...groups(
        open.filter((x) => !samePlace(x)),
        (x) => JSON.stringify([x.cause!.file, x.cause!.line ?? null]),
      ).values(),
    ]
      .filter((rows) => rows.length > 1)
      .sort(
        (a, b) =>
          b.length - a.length ||
          compare(position(a[0].cause!), position(b[0].cause!)),
      );
    if (shared.length) {
      const top = shared.slice(0, 10);
      w(
        "Some places in the code keep several checks open at once:",
        "",
        ...table("| Place | Checks | Rules |", "|---|---:|---|", [
          ...top.map((rows) => {
            const ids = [...new Set(rows.map((x) => x.rule))];
            const { file, line } = rows[0].cause!;
            return `| ${link(file!, line)} | ${number(rows.length)} | ${ids.slice(0, 5).map(code).join(", ")}${ids.length > 5 ? " and " + (ids.length - 5) + " more" : ""} |`;
          }),
        ]),
        ...(shared.length > top.length
          ? [
              `${count(shared.length - top.length, "more place")} of this kind ${shared.length - top.length === 1 ? "is" : "are"} in the list of checks, in brackets after the reason.`,
              "",
            ]
          : []),
      );
    }
    if (open.length > OPEN_ROWS)
      w(
        `To see all ${number(open.length)} open checks, filter [${REPORT_LIST}](${REPORT_LIST}) by the outcome \`Open\`.`,
        "",
      );
    else
      for (const [title, rows] of byCause)
        w(
          "### " + title,
          "",
          ...fold(
            rows.length === 1 ? "The check" : `All ${rows.length} checks`,
            table(
              "| # | Rule | Location | Reason |",
              "|---:|---|---|---|",
              rows.map(
                (x, i) =>
                  `| ${i + 1} | ${code(x.rule)} | ${link(x.file, x.line)} | ${text(x.cause?.reason ?? "")}${samePlace(x) ? "" : ", at " + link(x.cause!.file!, x.cause!.line)} |`,
              ),
            ),
          ),
        );
  }

  const rows = groups(checks, (x) => x.rule);
  const bound = [...groups(report.bindings, (x) => x.pack)].map(
    ([name, bindings]) => {
      const pack = packs.find((p) => p.name === name)!;
      const ids = new Set(bindings.flatMap((b) => b.rules));
      const own = [...ids].flatMap((id) => rows.get(id) ?? []);
      return {
        pack,
        ids,
        other: bindings.filter((b) => b.otherMajor),
        covered: bindings.some((b) => !b.otherMajor),
        versions: [...new Set(bindings.map((b) => b.version))].sort(),
        checks: own.length,
        totals: tally(own),
      };
    },
  );
  bound.sort(
    (a, b) =>
      b.checks - a.checks || compare(a.pack.dependency, b.pack.dependency),
  );
  if (bound.length)
    w(
      "## Results by library",
      "",
      "The following table lists the libraries in this project that have a rule pack.",
      "",
      ...table(
        "| Library | Installed | Rules " + HEADER,
        "|---|---|---:|---:|---:|---:|---:|",
        [
          ...bound.map(
            (b) =>
              `| ${code(b.pack.dependency)} | ${text(b.versions.join(", "))} | ${b.ids.size} | ${cells(b.totals)} |`,
          ),
          `| **Total** | | **${number(bound.reduce((n, b) => n + b.ids.size, 0))}** | ${ORDER.map((x) => "**" + number(totals[x]) + "**").join(" | ")} |`,
        ],
      ),
    );
  if (rows.size)
    w(
      ...fold(
        `Results by rule (${count(rows.size, "rule")})`,
        table(
          "| Rule | Requirement " + HEADER,
          "|---|---|---:|---:|---:|---:|",
          [...rows].map(([id, own]) => {
            const rule = byRule.get(id)?.rule;
            return `| ${rule ? "[" + code(id) + "](" + rule.source + ")" : code(id)} | ${text(rule?.requirement ?? rule?.fix ?? "")} | ${cells(tally(own))} |`;
          }),
        ),
      ),
    );

  const names = (label: string, items: string[], after = "") => {
    if (!items.length) return;
    const sorted = [...new Set(items)].sort(compare);
    if (sorted.length <= 10)
      w(`**${label}.** ${sorted.map(code).join(", ")}.${after}`, "");
    else
      w(
        `**${label}.** ${number(sorted.length)} in total.${after}`,
        "",
        ...fold(`All ${number(sorted.length)}`, [sorted.map(code).join(", ")]),
      );
  };
  const before = out.length;
  names(
    "Other major versions",
    bound
      .filter((b) => b.other.length)
      .flatMap((b) =>
        b.other.map(
          (x) =>
            `${b.pack.dependency} ${x.version} (rules cover ${b.pack.version})`,
        ),
      ),
    " Nobody reviewed the rules for these installed versions, so they did not run there.",
  );
  const unmatched = bound.filter((b) => b.covered && !b.checks);
  const hidden = new Set(report.unknown.map((x) => x.pack));
  names(
    "No matching code",
    unmatched
      .filter((b) => !hidden.has(b.pack.name))
      .map((b) => b.pack.dependency),
    " The rules for these libraries found no place to check. This does not mean that the code uses them correctly.",
  );
  names(
    "No check made",
    unmatched
      .filter((b) => hidden.has(b.pack.name))
      .map((b) => b.pack.dependency),
    " The rules for these libraries made no check, and some code could not be read. They may have missed a place there. The entries below name that code.",
  );
  const general = new Map<string, string>();
  names(
    "Version not found",
    wide.flatMap((x) => {
      const name = unbound(x.reason);
      return name ? [name + (x.consumer ? " in " + x.consumer : "")] : [];
    }),
    " The lock file does not show a usable version, so the rules for these libraries did not run there.",
  );
  if (broken.size) {
    const lines = [...broken]
      .sort((a, b) => compare(a[0], b[0]))
      .map(([file, gaps]) => {
        const reasons = [...new Set(gaps.map((x) => x.reason))];
        return `- ${link(file, gaps[0].line)}: ${sentence(reasons.slice(0, 3).join(", ") + (reasons.length > 3 ? ` and ${reasons.length - 3} more` : ""))}`;
      });
    w(
      "**Files that could not be read.** Code Assist did not check these files, or only in part. Checks of other files that use them can be missing too.",
      "",
    );
    if (lines.length <= 10) w(...lines, "");
    else w(...fold(`All ${number(lines.length)} files`, lines));
  }
  const elsewhere = groups(
    wide.filter((x) => !unbound(x.reason)),
    (x) => JSON.stringify([x.reason, x.file, x.line, x.file ? "" : x.consumer]),
  );
  for (const [key, gaps] of elsewhere) {
    const [x] = gaps;
    const ids = [...new Set(gaps.flatMap((g) => g.rules ?? []))].sort(compare);
    general.set(
      key,
      "- " +
        sentence(x.reason) +
        (x.file
          ? " " + link(x.file, x.line)
          : x.consumer
            ? " " + code(x.consumer)
            : "") +
        (ids.length
          ? ` Rules: ${ids.slice(0, 5).map(code).join(", ")}${ids.length > 5 ? ` and ${ids.length - 5} more` : ""}.`
          : ""),
    );
  }
  if (general.size) {
    const lines = [...general.values()].sort(compare);
    w("**Not analyzed, or only in part.**", "");
    if (lines.length <= 10) w(...lines, "");
    else w(...fold(`All ${number(lines.length)} places`, lines));
  }
  names("Excluded in the settings", input.left.excluded);
  names("Bundled or binary files", input.left.compiled);
  names("Files over the size limit", input.left.large);
  names(
    "Packages left out, because the project is over the size limit",
    input.left.packages.map((p) => `${p.name || "."} (${p.size} MB)`),
  );
  names(
    "Files in other languages",
    input.unread,
    " Only JavaScript and TypeScript files are checked.",
  );
  names("Dependencies without rules", input.unsupported);
  for (const note of input.notes) w("- " + sentence(note), "");
  if (out.length > before) out.splice(before, 0, "## Not covered", "");
  w(
    "## Reproduce",
    "",
    "Run `/code-assist:analyze` in Claude Code to write this report again. It then describes the code as it is at that time.",
    "",
  );
  return {
    page: out.join("\n"),
    list,
    summary: {
      checks: checks.length,
      failed: totals.violation,
      passed: totals.pass,
      open: totals.unknown,
      notApplicable: totals.inapplicable,
      unreadFiles: broken.size,
      complete: !incomplete,
      errors: errors.length,
      warnings: warnings.length,
    },
  };
}

// Neither the folder nor its files may be links out of the project.
export function writeProjectReport(root: string, page: string, list: string) {
  const type = (file: string) => fs.lstatSync(file, { throwIfNoEntry: false });
  let dir = root;
  for (const part of REPORT_FOLDER.split("/")) {
    dir = path.join(dir, part);
    if (!type(dir)) fs.mkdirSync(dir);
    else if (!type(dir)!.isDirectory())
      throw Error("Invalid report folder: " + REPORT_FOLDER);
  }
  const write = (name: string, contents: string) => {
    const file = path.join(dir, name);
    const old = type(file);
    if (old && !old.isFile()) throw Error("Invalid report file: " + name);
    const tmp = file + "." + process.pid + ".tmp";
    try {
      fs.writeFileSync(tmp, contents, { flag: "wx" });
      fs.renameSync(tmp, file);
    } finally {
      fs.rmSync(tmp, { force: true });
    }
  };
  if (!type(path.join(dir, ".gitignore"))) write(".gitignore", "*\n");
  write(REPORT_LIST, list);
  write(REPORT_PAGE, page);
}
