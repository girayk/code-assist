import { reportedOutcome, ruleAudit } from "../rule-policy";
import { type Pack } from "../pack";
import { Report, sourceFile } from "../model";
import { compare } from "../reconcile";
import { routeRoot } from "../packages";

function summarize(report: Report) {
  const pct = (n: number, total: number) =>
    total ? Math.round((n * 1000) / total) / 10 : 0;
  const counts = () => ({
    total: 0,
    pass: 0,
    unknown: 0,
    inapplicable: 0,
    violation: 0,
    ignored: 0,
    pending: 0,
  });
  const totals = counts();
  const scopes = new Map<string, typeof totals>();
  for (const e of report.evaluations) {
    const outcome = reportedOutcome(e);
    totals.total++;
    totals[outcome]++;
    const row = scopes.get(e.scope) ?? counts();
    row.total++;
    row[outcome]++;
    scopes.set(e.scope, row);
  }
  const reasons = new Map<string, number>();
  for (const g of report.unknown) {
    const normalized = g.reason
      .replace(/Unresolved registration path .*/, "Unresolved registration path <...>")
      .replace(/Incomplete registration scope for .*/, "Incomplete registration scope for <root>")
      .replace(/declaration:[^\s]+/g, "declaration:<local>")
      .replace(/unavailable value [^\s]+/g, "unavailable value <id>")
      .replace(/at [^\s]+:\d+/g, "at <file>:<line>");
    const key =
      (g.pack ?? "-") +
      " | " +
      normalized +
      " | " +
      (g.rules ? g.rules.join(",") : "ALL");
    reasons.set(key, (reasons.get(key) ?? 0) + 1);
  }
  return {
    ...ruleAudit(report),
    totals: {
      ...totals,
      passPercent: pct(totals.pass, totals.total),
      unknownPercent: pct(totals.unknown, totals.total),
      inapplicablePercent: pct(totals.inapplicable, totals.total),
    },
    bindings: report.bindings.map((b) => ({
      consumer: b.consumer,
      pack: b.pack,
      version: b.version,
      rules: b.rules.length,
      unverifiedRules: b.unverifiedRules.length,
    })),
    byScope: [...scopes.entries()].map(([scope, row]) => ({
      scope,
      ...row,
      passPercent: pct(row.pass, row.total),
      unknownPercent: pct(row.unknown, row.total),
    })),
    findings: report.findings.length,
    topUnknownReasons: [...reasons.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 20)
      .map(([key, count]) => ({ count, key })),
  };
}
// Dependency scopes are for comparison. Show the original diagnostic once
// even when a single broken file affects several packs or groups of rules.
function gapSummary(gaps: Report["unknown"]) {
  const messages = new Set<string>();
  for (const gap of gaps)
    if (gap.file && !gap.affectedFiles)
      messages.add(gap.file + ":" + (gap.line ?? 1) + " " + gap.reason);
  for (const gap of gaps)
    if (!gap.file && !gap.affectedFiles)
      messages.add((gap.consumer ? gap.consumer + " " : "") + gap.reason);
  return [...messages];
}
// The checks that a change switched off. `stopped`: a file, a package or its
// lock file can no longer be read. `packs`: the package had a release for a pack
// before and now nothing names it, or a new manifest took files away from it.
function switchedOff(
  before: Report,
  after: Report,
  files: Record<string, string>,
  packs: readonly Pack[],
  only?: string,
  byRevision?: ReadonlyMap<string,Pack>,
) {
  const id = (x: { consumer: string; pack?: string }) =>
    JSON.stringify([x.consumer, x.pack]);
  const lost = before.bindings.filter(
    (x) =>
      !x.otherMajor &&
      (only === undefined || x.consumer === only) &&
      !after.bindings.some((y) => id(y) === id(x)),
  );
  const ids = new Set(lost.map(id));
  const stops = (r: Report) => r.unknown.filter((x) => x.stopped);
  const known = new Set(gapSummary(stops(before)));
  const unbound = after.unknown.filter(
    (x) =>
      x.pack &&
      !x.rules &&
      !x.file &&
      ids.has(id(x)) &&
      !stops(after).some((y) => !y.file && y.consumer === x.consumer),
  );
  const roots = new Set(before.inputs?.map((x) => x.consumer));
  const taken = (after.inputs ?? []).flatMap(({ consumer }) => {
    if (roots.has(consumer) || (only !== undefined && consumer !== only)) return [];
    const texts = Object.keys(files)
      .filter((f) => sourceFile(f) && f.startsWith(consumer + "/"))
      .map((f) => files[f]);
    const names = before.bindings
      .filter(
        (x) =>
          !x.otherMajor &&
          (consumer + "/").startsWith(x.consumer && x.consumer + "/") &&
          !after.bindings.some((y) => y.consumer === consumer && y.pack === x.pack),
      )
      .flatMap((x) => {
        const pack = x.revisionKey ? byRevision?.get(x.revisionKey) : packs.find((p) => p.name === x.pack);
        const name = pack?.dependency;
        const used =
          pack?.files?.trees?.some((t) => routeRoot(x.consumer, consumer, t)) ||
          texts.some((t) => ['"', "'"].some((q) => t.includes(q + name + q) || t.includes(q + name + "/")));
        return name && used ? [name] : [];
      });
    return names.length
      ? [
          `${consumer}/package.json makes a package of its own that does not declare ${[...new Set(names)].join(", ")}`,
        ]
      : [];
  });
  return {
    stopped: gapSummary(stops(after)).filter((x) => !known.has(x)),
    packs: [...gapSummary(unbound), ...taken],
  };
}
function brief(
  d: ReturnType<typeof compare>,
  options: { showUnknown?: boolean; previousUnknown?: Report["unknown"] } = {},
) {
  const prevGaps = options.previousUnknown
    ? new Set(gapSummary(options.previousUnknown))
    : undefined;
  const unknownLines = options.showUnknown
    ? gapSummary(d.unknown).filter((line) => !prevGaps || !prevGaps.has(line))
    : [];
  return [
    ...(d.added.length > 4
      ? [String(d.added.length) + " new violations. Showing the first four."]
      : []),
    ...d.added
      .slice(0, 4)
      .map(
        (x) =>
          x.rule +
          " " +
          x.version +
          " " +
          x.file +
          ":" +
          x.line +
          " " +
          x.message +
          " " +
          x.related.map((r) => r.file + ":" + r.line).join(", ") +
          " " +
          x.source,
      ),
    ...(d.ask ?? []).map(x => "Pending owner decision for " + x.rule + " " + x.file + ":" + x.line + " " + x.message + " " + x.source),
    ...d.advisory
      .slice(0, 3)
      .map(
        (x) =>
          "Advisory " +
          (x.unverified
            ? "target " +
              JSON.stringify(x.unverified.target) +
              " evidence " +
              JSON.stringify(x.unverified.evidence) +
              " "
            : "") +
          x.rule +
          " " +
          x.file +
          ":" +
          x.line +
          " " +
          x.message +
          " " +
          x.source,
      ),
    ...d.uncertain
      .slice(0, 3)
      .map((x) => "Unknown novelty " + x.rule + " " + x.file + ":" + x.line),
    ...unknownLines
      .slice(0, 3)
      .map((x) => "Incomplete " + x),
    ...[...new Set(d.reuse.map((x) => x.candidate.key))].slice(0, 3).map(
      (key) =>
        "Possible reuse for " +
        key +
        " — inspect " +
        d.reuse
          .filter((x) => x.candidate.key === key)
          .slice(0, 3)
          .map((x) => x.existing.key + " at " + x.existing.file + ":" + x.existing.line)
          .join(", ") +
        ". Use it when it does the same work.",
    ),
  ]
    .join("\n")
    .slice(0, 3500);
}

export { summarize, gapSummary, switchedOff, brief };
