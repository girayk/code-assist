const { test } = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { analyze } = require("../.build/engine");
const { loadPacks } = require("../.build/pack");
const {
  buildProjectReport,
  explainCause,
  writeProjectReport,
} = require("../.build/project-report");
const packs = loadPacks("packs");
const next = packs.find((p) => p.name === "nextjs");
const cli = path.resolve("plugins/claude/dist/cli.cjs");

function project(pack, files) {
  const dependencies = { [pack.dependency]: pack.version, ...pack.requires };
  return {
    "package.json": JSON.stringify({ name: "sample-app", dependencies }),
    "package-lock.json": JSON.stringify({
      packages: Object.fromEntries(
        Object.entries(dependencies).map(([name, version]) => [
          "node_modules/" + name,
          { version },
        ]),
      ),
    }),
    ...files,
  };
}
const build = (report, extra = {}) =>
  buildProjectReport({
    report,
    packs,
    project: "sample-app",
    version: "1.2.3",
    packRelease: "v1",
    date: new Date("2026-01-02T03:04:05Z"),
    sources: 3,
    policyFindings: [],
    left: { compiled: [], large: [], excluded: [], packages: [] },
    unread: [],
    unsupported: [],
    notes: [],
    ...extra,
  });
// A reader for the list, so that the test does not trust the writer.
function parse(csv) {
  const rows = [[]];
  let value = "";
  let quoted = false;
  for (let i = 0; i < csv.length; i++) {
    const c = csv[i];
    if (quoted) {
      if (c !== '"') value += c;
      else if (csv[i + 1] === '"') {
        value += c;
        i++;
      } else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === "," || c === "\n") {
      rows.at(-1).push(value);
      value = "";
      if (c === "\n") rows.push([]);
    } else value += c;
  }
  rows.pop();
  const [head, ...body] = rows;
  return body.map((row) => Object.fromEntries(head.map((h, i) => [h, row[i]])));
}
const open = (report) =>
  report.evaluations.filter((x) => x.outcome === "unknown");

test("checks under an unreadable configuration name the expression that hides it", () => {
  const report = analyze(
    project(next, {
      "next.config.ts": [
        'import { wrap } from "unknown-plugin";',
        "const config = {};",
        "",
        "export default wrap(config);",
      ].join("\n"),
      "app/page.tsx": "export default function Page() { return <p/> }",
      "app/layout.tsx":
        "export default function Layout({ children }) { return <html><body>{children}</body></html> }",
      "pages/api/data.ts": "export default function handler() {}",
    }),
    [next],
  );
  const rows = open(report);
  // Rules on the default layout, on a setting and on a setting with files.
  for (const rule of ["NEXT-APP-001", "NEXT-CONFIG-001", "NEXT-EXPORT-API"])
    assert.ok(
      rows.some((x) => x.rule === rule),
      rule,
    );
  for (const row of rows) {
    assert.ok(row.cause?.reason, row.rule);
    assert.match(row.cause.reason, /configuration/, row.rule);
    assert.deepEqual(
      [row.cause.file, row.cause.line],
      ["next.config.ts", 4],
      row.rule,
    );
  }
});

test("a readable configuration leaves no cause behind", () => {
  const report = analyze(
    project(next, {
      "next.config.ts": "export default {};",
      "app/page.tsx": "export default function Page() { return <p/> }",
      "app/layout.tsx":
        "export default function Layout({ children }) { return <html><body>{children}</body></html> }",
    }),
    [next],
  );
  assert.ok(report.evaluations.some((x) => x.outcome === "pass"));
  for (const row of report.evaluations)
    assert.equal(!!row.cause, row.outcome === "unknown", row.rule);
});

test("a broken file is the cause of the checks that it opens", () => {
  const report = analyze(
    project(next, {
      "app/page.tsx":
        "export default function Page() { return <p/> }\nconst = 1;",
      "app/layout.tsx":
        "export default function Layout({ children }) { return <html><body>{children}</body></html> }",
    }),
    [next],
  );
  const broken = open(report).filter((x) =>
    x.cause.reason.startsWith("Syntax error"),
  );
  assert.ok(broken.length);
  for (const row of broken) {
    assert.equal(row.cause.file, "app/page.tsx");
    assert.equal(row.cause.line, 2);
  }
});

test("with two broken files, no check blames the wrong one", () => {
  const report = analyze(
    project(next, {
      "app/a/page.tsx":
        "export default function A() { return <p/> }\nconst = 1;",
      "app/b/page.tsx":
        "\nexport default function B() { return <p/> }\n\nconst = 1;",
      "app/c/page.tsx":
        'import A from "../a/page";\nexport default function C() { return <A/> }',
      "app/layout.tsx":
        "export default function Layout({ children }) { return <html><body>{children}</body></html> }",
    }),
    [next],
  );
  const lines = { "app/a/page.tsx": 2, "app/b/page.tsx": 4 };
  const seen = new Set();
  for (const row of open(report)) {
    if (!row.cause.reason.startsWith("Syntax error")) continue;
    if (lines[row.file]) {
      seen.add(row.file);
      assert.equal(row.cause.file, row.file);
      assert.equal(row.cause.line, lines[row.file]);
    } else assert.equal(row.cause.file, undefined, row.file);
  }
  assert.equal(seen.size, 2);
  // It needs one of the two, and the page does not claim to know which.
  assert.ok(
    open(report).some(
      (x) =>
        x.file === "app/c/page.tsx" &&
        x.cause.reason.startsWith("Syntax error") &&
        !x.cause.file,
    ),
  );
});

test("a broken file is named even if no check is left in it", () => {
  const jwt = packs.find((p) => p.name === "nest-jwt");
  const call =
    'import { JwtModule } from "@nestjs/jwt";\nexport const feature = JwtModule.register();\n';
  const files = { "src/db.ts": call, "src/other.ts": call };
  const whole = analyze(project(jwt, files), [jwt]);
  assert.ok(whole.findings.some((x) => x.file === "src/db.ts"));
  // The open comment hides the whole file from the analysis.
  const report = analyze(
    project(jwt, { ...files, "src/db.ts": "/* note\n" + call }),
    [jwt],
  );
  assert.equal(
    report.evaluations.some((x) => x.file === "src/db.ts"),
    false,
  );
  const { page, summary } = build(report);
  assert.match(page.split("\n")[2], /1 file could not be read/);
  assert.match(page.split("\n")[2], /see "Not covered"/);
  assert.match(
    page,
    /\*\*Files that could not be read\.\*\*[^]*- \[src\/db\.ts:\d+\]\(\.\.\/\.\.\/src\/db\.ts#L\d+\): Syntax error TS1010\./,
  );
  assert.equal(summary.unreadFiles, 1);
  assert.equal(summary.complete, false);
  const clean = build(
    analyze(project(jwt, { "src/db.ts": "/* note\n" + call }), [jwt]),
  ).page;
  assert.doesNotMatch(clean, /no problems/);
  assert.match(clean, /src\/db\.ts/);
});

test("a file that needs a broken file is not called unreadable", () => {
  const jwt = packs.find((p) => p.name === "nest-jwt");
  const report = analyze(
    project(jwt, {
      "src/options.ts": 'export const options = { secret: "x" };\nconst = 1;',
      "src/auth.ts": `import { JwtService } from "@nestjs/jwt";
import { options } from "./options";
export const sign = (jwt: JwtService, load: any) => jwt.sign(load(), options);
`,
    }),
    [jwt],
  );
  // The analysis records a gap without rules in the healthy file as well.
  const own = report.unknown.filter(
    (x) => x.file === "src/auth.ts" && !x.rules?.length,
  );
  assert.ok(own.length);
  const { page, summary } = build(report);
  assert.equal(summary.unreadFiles, 1);
  assert.match(page.split("\n")[2], /1 file could not be read/);
  const section = page.slice(page.indexOf("**Files that could not be read.**"));
  const [files, rest] = section.split("**Not analyzed, or only in part.**");
  assert.match(files, /src\/options\.ts/);
  assert.doesNotMatch(files, /src\/auth\.ts/);
  // What was recorded there is an open check or has its own line.
  for (const gap of own)
    assert.ok(
      rest?.includes(gap.reason) ||
        open(report).some((x) => x.candidate === gap.candidate),
      gap.reason,
    );
  // Without a check, only the line under "Not covered" can name it.
  const alone = build({
    ...report,
    evaluations: [passed],
    unknown: report.unknown.map(({ candidate: _, ...x }) => x),
  });
  assert.equal(alone.summary.unreadFiles, 1);
  assert.ok(
    alone.page
      .split("**Not analyzed, or only in part.**")[1]
      .includes("src/auth.ts"),
  );
});

test("a call behind a compatibility check blames that check", () => {
  const jwt = packs.find((p) => p.name === "nest-jwt");
  const source = (guard) =>
    `import { JwtModule } from "@nestjs/jwt";\nimport { version } from "@nestjs/jwt/package.json";\nexport const feature = ${guard}JwtModule.register();\n`;
  const plain = analyze(project(jwt, { "src/db.ts": source("") }), [jwt]);
  const failed = plain.evaluations.filter((x) => x.outcome === "violation");
  assert.ok(failed.length);
  const guarded = analyze(
    project(jwt, {
      "src/db.ts": source('version.startsWith("10") && '),
    }),
    [jwt],
  );
  for (const { rule } of failed) {
    const row = guarded.evaluations.find((x) => x.rule === rule);
    assert.equal(row.outcome, "unknown");
    assert.match(row.cause.reason, /^A compatibility check guards /);
  }
});

// The rule and the call come from the packs, so this follows their changes.
test("a condition, not an argument, is the cause for a call that it decides", () => {
  const jwt = packs.find((p) => p.name === "nest-jwt");
  const source = (guard) => `import { Global, Module } from "@nestjs/common";
import { JwtModule } from "@nestjs/jwt";
const secret = "x".repeat(40);
export const feature = ${guard}JwtModule.register({ secret });
`;
  const plain = analyze(project(jwt, { "src/app.module.ts": source("") }), [
    jwt,
  ]);
  const guarded = analyze(
    project(jwt, {
      "src/app.module.ts": source('secret\n  && "ready"\n  && '),
    }),
    [jwt],
  );
  const conditional = open(guarded).filter((x) =>
    x.cause.reason.startsWith("A condition decides"),
  );
  assert.ok(conditional.length);
  for (const row of conditional) {
    assert.equal(row.cause.file, "src/app.module.ts");
    assert.equal(row.cause.line, 4);
    assert.equal(
      open(plain).some((x) => x.cause.reason === row.cause.reason),
      false,
    );
  }
});

test("the page and the list agree with the analysis, check by check", () => {
  const report = analyze(
    project(next, {
      "next.config.ts": "export default runtime();",
      "app/(a)/about/page.tsx": "export default function A() { return <p/> }",
      "app/(b)/about/page.tsx": "export default function B() { return <p/> }",
      "app/[id]/page.tsx": "export default function C() { return <p/> }",
      "app/layout.tsx":
        "export default function Layout({ children }) { return <html><body>{children}</body></html> }",
    }),
    [next],
  );
  const { page, list, summary } = build(report);
  const names = {
    violation: "Failed",
    pass: "Passed",
    unknown: "Open",
    inapplicable: "Not applicable",
  };
  const key = (...x) => JSON.stringify(x);
  const rows = parse(list);
  assert.deepEqual(
    rows.map((x) => key(x.rule, x.outcome, x.file, x.line)).sort(),
    report.evaluations
      .map((x) => key(x.rule, names[x.outcome], x.file, String(x.line)))
      .sort(),
  );
  for (const row of rows) {
    assert.equal(row.library, next.dependency);
    assert.equal(!!row.reason, row.outcome === "Open", row.rule);
  }
  assert.equal(
    summary.checks,
    summary.failed + summary.passed + summary.open + summary.notApplicable,
  );
  assert.ok(summary.open && summary.failed);
  assert.equal(summary.errors + summary.warnings, report.findings.length);
  // Every open check has a row with its place on the page.
  const section = page.slice(
    page.indexOf("## Open checks"),
    page.indexOf("## Results by library"),
  );
  const numbered = section.match(/^\| \d+ \| `[^`]+` \| \[/gm);
  assert.equal(numbered.length, summary.open);
  assert.ok(section.includes("../../next.config.ts#L1"));
  // Characters of a file name do not break its link.
  assert.ok(page.includes("../../app/%5Bid%5D/page.tsx#L1"));
  assert.ok(page.includes("../../app/%28a%29/about/page.tsx#L1"));
  assert.doesNotMatch(page, /\bundefined\b|\bNaN\b|\[object/);
});

test("the page keeps unreviewed findings apart from open and missing checks", () => {
  const site = { consumer: "", pack: next.name, version: next.version };
  const evaluation = (outcome, file, extra = {}) => ({
    scope: "#" + next.name,
    candidate: file,
    rule: "NEXT-APP-001",
    outcome,
    file,
    line: 1,
    ...extra,
  });
  const { page, list, summary } = build(
    {
      evaluations: [
        evaluation("violation", "app/a|b.tsx"),
        evaluation("unknown", 'app/x,"y".tsx', {
          cause: { reason: "Unresolved <view> entry" },
        }),
      ],
      bindings: [{ ...site, rules: ["NEXT-APP-001"] }],
      findings: [
        {
          ...site,
          rule: "NEXT-APP-001",
          subject: "a",
          file: "app/a|b.tsx",
          line: 1,
          source: "https://example.com/source",
          message: "Broken <b>layout</b>",
          related: [],
        },
      ],
      unknown: [
        {
          consumer: "lib",
          reason: "Package not checked: too large",
          stopped: true,
        },
        {
          consumer: "app",
          reason:
            "No verified release binding for demo (missing lock evidence)",
        },
      ],
    },
    {
      unread: ["src/Page.demo"],
      unsupported: ["left-pad"],
      policyFindings: [
        {
          rule: "POLICY-X",
          file: "src/a.ts",
          line: 2,
          message: "Own rule",
          enforce: "ask",
        },
      ],
    },
  );
  assert.equal(
    parse(list).find((x) => x.outcome === "Open").file,
    'app/x,"y".tsx',
  );
  assert.equal(summary.errors, 1);
  assert.match(page, /reports 1 error\. Nobody has reviewed it yet\./);
  assert.match(page, /\| Review \| Not reviewed \|/);
  assert.match(page, /An open check is not a pass/);
  // Text of the project cannot add markup or table cells.
  assert.doesNotMatch(page, /<b>|<view>/);
  assert.ok(page.includes("app/a\\|b.tsx:1"));
  assert.match(page, /Parts of the project were not checked/);
  assert.match(page, /\*\*Version not found\.\*\* `demo in app`\./);
  assert.match(page, /too large\. `lib`/);
  assert.match(page, /`src\/Page\.demo`/);
  assert.match(page, /`left-pad`/);
  assert.match(page, /POLICY-X/);
});

test("a project without checks does not look clean", () => {
  const { page } = build({
    evaluations: [],
    bindings: [],
    findings: [],
    unknown: [],
  });
  assert.match(page, /says nothing about its code/);
  assert.doesNotMatch(page, /no problems|## Results/);
});

const binding = (pack, extra = {}) => ({
  consumer: "",
  pack: pack.name,
  version: pack.version,
  rules: ["NEXT-APP-001"],
  ...extra,
});
const passed = {
  scope: "#" + next.name,
  candidate: "a",
  rule: "NEXT-APP-001",
  outcome: "pass",
  file: "app/a.tsx",
  line: 1,
};

test("a gap without a check is on the page with its rules", () => {
  const jwt = packs.find((p) => p.name === "nest-jwt");
  const gap = {
    consumer: "",
    pack: jwt.name,
    file: "src/main.ts",
    line: 7,
    reason: "Unresolved demo scope",
    rules: ["DEMO-1"],
  };
  const report = {
    evaluations: [passed],
    bindings: [binding(next), binding(jwt, { rules: ["DEMO-1"] })],
    findings: [],
    unknown: [gap, { ...gap, rules: ["DEMO-2"] }],
  };
  const { page } = build(report);
  assert.match(page.split("\n")[2], /in the parts that it could check/);
  assert.match(
    page,
    /Unresolved demo scope\. \[src\/main\.ts:7\]\([^)]*\) Rules: `DEMO-1`, `DEMO-2`\./,
  );
  // There is a place, so the page must not say that there is none.
  assert.doesNotMatch(page, /No matching code/);
  assert.match(page, /\*\*No check made\.\*\* `@nestjs\/jwt`/);
  // A gap whose candidate has no result is not lost either.
  assert.match(
    build({ ...report, unknown: [{ ...gap, candidate: "gone" }] }).page,
    /Unresolved demo scope/,
  );
  assert.match(build({ ...report, unknown: [] }).page, /No matching code/);
});

test("only a complete analysis without findings has no problems", () => {
  const report = {
    evaluations: [passed],
    bindings: [binding(next)],
    findings: [],
    unknown: [],
  };
  const headline = (extra, change = {}) =>
    build({ ...report, ...change }, extra).page.split("\n")[2];
  const left = { compiled: [], large: [], excluded: [], packages: [] };
  assert.equal(headline({}), "Code Assist reports no problems.");
  const own = {
    rule: "OWN",
    file: "a.ts",
    line: 1,
    message: "x",
    enforce: "deny",
  };
  const policy = headline({ policyFindings: [own] });
  assert.doesNotMatch(policy, /no problems/);
  assert.match(policy, /policy of this project has 1 finding/);
  for (const line of [
    headline({ left: { ...left, large: ["big.ts"] } }),
    headline({ left: { ...left, packages: [{ name: "x", size: 9 }] } }),
    headline({ left: { ...left, compiled: ["dist/a.js"] } }),
    headline({ left: { ...left, excluded: ["old/**"] } }),
    headline({ notes: ["Raw SQL is not checked"] }),
    headline({ unread: ["src/Page.demo"] }),
    headline({ unsupported: ["left-pad"] }),
    headline({}, { bindings: [binding(next, { otherMajor: true })] }),
  ]) {
    assert.doesNotMatch(line, /no problems/);
    assert.match(line, /"Not covered"/);
  }
  assert.match(
    build({ ...report, bindings: [binding(next, { otherMajor: true })] }).page,
    /so they did not run there/,
  );
});

test("a name in a reason does not decide its group", () => {
  const same = (a, b) =>
    assert.equal(explainCause(a).title, explainCause(b).title, a);
  same(
    "Unresolved argument of demo#useLayoutEffect",
    "Unresolved argument of demo#run",
  );
  same("Cannot verify demo#run settings", "Cannot verify demo#run port");
  same("Unresolved result for OPTIONS", "Unresolved result for GET");
  same("Unresolved entry OPTIONS", "Unresolved entry GET");
  same(
    "Unresolved registration path app.view.controller",
    "Unresolved registration path app.data",
  );
});

test("each kind of cause has words of its own", () => {
  const titles = [
    "Syntax error TS1005",
    "Cannot resolve configuration",
    "The surrounding test expects an error",
    "A condition decides whether demo#run runs",
    "Unresolved argument of demo#run",
    "Unresolved invocation target",
    "Unsupported view flow",
    "Unresolved entry GET",
    "Something new",
  ].map((x) => explainCause(x).title);
  assert.equal(new Set(titles).size, titles.length);
});

function folder(t, files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "code-assist-report-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
  }
  return dir;
}
const run = (dir, ...args) =>
  spawnSync(process.execPath, [cli, ...args], { cwd: dir, encoding: "utf8" });

test("report and analyze write the files, which Git ignores", (t) => {
  const dir = folder(t, {
    ...project(next, {
      "app/page.tsx": "export default function Page() { return <p/> }",
      "app/layout.tsx":
        "export default function Layout({ children }) { return <html><body>{children}</body></html> }",
    }),
    ".code-assist/config.json": JSON.stringify({ enabled: true }),
  });
  const git = (...args) =>
    spawnSync("git", args, { cwd: dir, encoding: "utf8" });
  const user = ["-c", "user.name=t", "-c", "user.email=t@example.com"];
  git("init", "-q");
  git("add", "-A");
  assert.equal(git(...user, "commit", "-qm", "start").status, 0);
  const made = run(dir, "report");
  assert.equal(made.status, 0, made.stderr);
  const result = JSON.parse(made.stdout);
  const page = fs.readFileSync(path.join(dir, result.path), "utf8");
  assert.match(page, /^# sample-app\n/);
  assert.equal(
    parse(fs.readFileSync(path.join(dir, result.list), "utf8")).length,
    result.checks,
  );
  assert.ok(result.checks > 0);
  const commit = git("rev-parse", "HEAD").stdout.trim().slice(0, 12);
  assert.match(page, new RegExp("\\| Commit \\| `" + commit + "` \\|"));
  assert.equal(git("status", "--porcelain").stdout, "");

  fs.appendFileSync(path.join(dir, "app/page.tsx"), "\n");
  const again = run(dir, "analyze");
  assert.deepEqual(JSON.parse(again.stdout).report, result);
  assert.match(
    fs.readFileSync(path.join(dir, result.path), "utf8"),
    /changes that are not committed/,
  );
});

test("the report does not follow a link out of the project", (t) => {
  const dir = folder(t, { ".code-assist/config.json": "{}" });
  const other = folder(t, { "keep.txt": "keep" });
  fs.symlinkSync(other, path.join(dir, ".code-assist/report"));
  assert.throws(
    () => writeProjectReport(dir, "page", "list"),
    /Invalid report/,
  );
  assert.deepEqual(fs.readdirSync(other), ["keep.txt"]);
  fs.unlinkSync(path.join(dir, ".code-assist/report"));
  fs.mkdirSync(path.join(dir, ".code-assist/report"));
  fs.symlinkSync(
    path.join(other, "keep.txt"),
    path.join(dir, ".code-assist/report/report.md"),
  );
  assert.throws(
    () => writeProjectReport(dir, "page", "list"),
    /Invalid report/,
  );
  assert.equal(fs.readFileSync(path.join(other, "keep.txt"), "utf8"), "keep");
});

test("ignored passing and violating candidates retain raw evidence without enforcement", () => {
  const { summarize } = require("../.build/cli/summary");
  const { compare } = require("../.build/reconcile");
  const rule = "NEXT-APP-001";
  const key = "npm/next/v16#" + rule;
  const files = project(next, {
    "app/extra/page.tsx": "export default function Extra(){}",
    "app/items/page.tsx": "export default function Page(){}",
  });
  const changed = {
    ...files,
    "app/items/route.ts": "export function GET(){return new Response(null)}",
  };
  const settings = { rulePolicy: { version: 1, overrides: { [key]: "ignore" } } };
  const report = analyze(changed, [next], settings);
  const rows = report.evaluations.filter(e => e.rule === rule);
  assert.deepEqual(rows.map(e => e.outcome).sort(), ["pass", "violation"]);
  for (const row of rows) {
    assert.equal(row.rulePolicy?.key, key);
    assert.equal(row.rulePolicy.effective, "ignore");
  }
  const diff = compare(analyze(files, [next], settings), report);
  assert.equal(diff.added.length, 0);
  assert.equal(diff.ask, undefined);
  assert.equal(diff.ignored.length, 1);
  const passes = report.evaluations.filter(e => e.rule !== rule && e.outcome === "pass").length;
  const { totals, byScope } = summarize(report);
  for (const result of [totals, byScope[0]]) {
    assert.equal(result.ignored, 2);
    assert.equal(result.pass, passes);
    assert.equal(result.violation, 0);
    assert.equal(result.total, result.pass + result.ignored + result.unknown + result.inapplicable);
  }
  const { summary, page, list } = build(report);
  assert.equal(summary.passed, passes);
  assert.equal(summary.failed, 0);
  assert.equal(summary.ignored, 2);
  assert.equal(summary.errors, 0);
  assert.match(page, /\| Ignored \| 2 \|/);
  assert.doesNotMatch(page, /0 failed checks? led to/);
  const csv = parse(list).filter(e => e.rule === rule);
  assert.deepEqual(csv.map(e => e.rawOutcome).sort(), ["pass", "violation"]);
  assert.ok(csv.every(e => e.outcome === "Ignored" && e.action === "ignore"));
});
