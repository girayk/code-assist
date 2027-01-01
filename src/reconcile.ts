// Compares two reports. Free of the compiler, so that a hook which needs no new
// analysis does not load the engine.
import { append, type Finding, type Gap, type Report } from "./model";
import { ruleDecision } from "./rule-policy";
import { reuse } from "./reuse";

export function fileMatch(gap: Gap) {
  const files = gap.affectedFiles && new Set(gap.affectedFiles);
  return (
    file: string,
    partition: string | undefined,
    related: Finding["related"],
  ) =>
    !files ||
    files.has(file) ||
    (partition !== undefined && files.has(partition)) ||
    related.some((site) => files.has(site.file));
}
export const findingKey = (f: Finding) =>
  JSON.stringify([
    f.consumer,
    f.pack,
    f.version,
    f.unverified,
    f.rule,
    f.subject,
  ]);
const binding = (x: { consumer: string; pack?: string }) =>
  JSON.stringify([x.consumer, x.pack]);

// A question about a whole package, such as an unknown start.
const general = (x: Gap) => !x.rules && !x.group && x.slot === undefined;
// The evaluations that a stored report needs for a later comparison: while
// such a question is open, only a candidate that passed proves a new failure.
export function openPasses(report: Report) {
  const open = new Set(
    report.unknown
      .filter(general)
      .map((x) => x.consumer + "#" + (x.pack ?? "")),
  );
  return report.evaluations.filter(
    (x) =>
      x.outcome === "pass" &&
      (open.has(x.scope) || open.has(x.scope.split("#")[0] + "#")),
  );
}

// A disappearing positional gap may have moved within its group. Keep the
// direction symmetric when testing whether an old finding has been resolved.
function incomplete(view: Report, other: Report) {
  const position = (x: Gap, rule: string) =>
    JSON.stringify([x.consumer, x.pack, x.partition, x.group, x.slot, rule]);
  const retained = new Set<string>();
  for (const gap of other.unknown)
    if (typeof gap.slot === "number")
      for (const rule of gap.rules ?? []) retained.add(position(gap, rule));

  const scannedOwners = new Map<string, Set<string>>();
  for (const scan of view.scans) {
    if (!scan.domain.startsWith("dependency owners ")) continue;
    let set = scannedOwners.get(scan.scope);
    if (!set) scannedOwners.set(scan.scope, (set = new Set()));
    for (const input of scan.inputs) {
      const parsed = JSON.parse(input) as [string, string | null, string];
      const [unitId] = JSON.parse(parsed[0]) as [string];
      set.add(JSON.stringify([unitId, parsed[1] ?? "", parsed[2]]));
    }
  }
  const ownerScanned = (f: Finding) => {
    if (!f.group?.startsWith("[")) return false;
    const set = scannedOwners.get(f.consumer + "#" + f.pack);
    if (!set) return false;
    const [unitGroup, reg, owner] = JSON.parse(f.group) as [
      string,
      string,
      string,
    ];
    const ownerFile = owner.startsWith("declaration:")
      ? owner.slice("declaration:".length).split("#")[0]
      : f.file;
    return (
      set.has(JSON.stringify([unitGroup, reg, ownerFile])) ||
      set.has(JSON.stringify([unitGroup, "", ownerFile]))
    );
  };
  // The same candidates passed in this view, so an open question about the
  // whole application does not concern them.
  let passed: Set<string> | undefined;
  const candidate = (x: Report["evaluations"][number]) =>
    JSON.stringify([x.scope, x.rule, x.candidate]);
  const proven = (f: Finding) => {
    passed ??= new Set(
      view.evaluations.filter((x) => x.outcome === "pass").map(candidate),
    );
    const failed = other.evaluations.filter(
      (x) =>
        x.outcome === "violation" &&
        x.rule === f.rule &&
        x.file === f.file &&
        x.line === f.line &&
        x.scope === f.consumer + "#" + f.pack,
    );
    return failed.length > 0 && failed.every((x) => passed!.has(candidate(x)));
  };
  const gaps = new Map<string, ((f: Finding) => boolean)[]>();
  for (const x of view.unknown) {
    if (x.rules && !x.rules.length) continue;
    const k = binding(x);
    const list = gaps.get(k) ?? [];
    const matches = fileMatch(x);
    const openScopeOnly =
      !!x.partition &&
      !x.group &&
      x.slot === undefined &&
      !x.affectedFiles &&
      x.reason.startsWith("Incomplete registration scope for ");
    list.push(
      (f) =>
        (!openScopeOnly || !ownerScanned(f)) &&
        (!x.partition || x.partition === f.partition) &&
        (!x.group || x.group === f.group) &&
        (x.slot === undefined ||
          x.slot === f.slot ||
          (typeof x.slot === "number" &&
            typeof f.slot === "number" &&
            !retained.has(position(x, f.rule)))) &&
        (!x.rules || x.rules.includes(f.rule)) &&
        matches(f.file, f.partition, f.related) &&
        !(general(x) && proven(f)),
    );
    gaps.set(k, list);
  }
  const bindings = new Map(view.bindings.map((x) => [binding(x), x]));
  return (f: Finding) => {
    const k = binding(f);
    return (
      bindings.get(k)?.version !== f.version ||
      bindings.get(k)?.unverifiedRules.includes(f.rule) ||
      gaps.get(k)?.some((match) => match(f)) ||
      gaps.get(binding({ consumer: f.consumer }))?.some((match) => match(f))
    );
  };
}

function bySubject(findings: Finding[]) {
  const groups = new Map<string, Finding[]>();
  for (const f of findings) {
    const key = findingKey(f);
    const list = groups.get(key) ?? [];
    list.push(f);
    groups.set(key, list);
  }
  return groups;
}

// Allocate old occurrences before outstanding ones. A prompt accepts other
// changes, but a missing binding or overlapping gap cannot certify a fix.
export function reconcile(
  before: Report,
  after: Report,
  outstanding: Finding[] = [],
  prompt = false,
) {
  const old = bySubject(before.findings);
  const due = bySubject(outstanding);
  const unknownBefore = incomplete(before, after);
  const prior = new Map(before.bindings.map((x) => [binding(x), x.revision]));
  const current = new Map(after.bindings.map((x) => [binding(x), x.revision]));
  const owners = new Set(
    before.map.filter((x) => x.kind === "owner").map((x) => x.file),
  );
  const added: Finding[] = [],
    advisory: Finding[] = [],
    ask: Finding[] = [],
    ignored: Finding[] = [],
    uncertain: Finding[] = [],
    pending: Finding[] = [],
    accepted: Finding[] = [];
  for (const f of after.findings) {
    const key = findingKey(f);
    if (old.get(key)?.pop()) {
      if (prompt) accepted.push(f);
      continue;
    }
    const decision = ruleDecision(f);
    if (decision === "ignored") {
      if (prompt) accepted.push(f);
      else ignored.push(f);
      continue;
    }
    if (f.unverified) {
      if (prompt) accepted.push(f);
      else advisory.push(f);
      continue;
    }
    if (!due.get(key)?.pop()) {
      if (prompt) {
        accepted.push(f);
        continue;
      }
      const k = binding(f);
      if (prior.get(k) !== current.get(k) || unknownBefore(f)) {
        // The same assumption held before, so its gap says nothing about the age.
        (f.assumed ? advisory : uncertain).push(f);
        continue;
      }
    }
    if (decision === "ask") {
      pending.push(f);
      if (!prompt) ask.push(f);
      continue;
    }
    if (decision === "advisory") {
      if (!prompt) advisory.push(f);
      continue;
    }
    pending.push(f);
    if (prompt) continue;
    const oldSite = owners.has(f.file);
    const created = f.related.find((p) => !owners.has(p.file));
    if (oldSite && created)
      added.push({
        ...f,
        ...created,
        related: [{ file: f.file, line: f.line }],
      });
    else added.push(f);
  }
  let hidden = 0;
  if (due.size) {
    const unknownAfter = incomplete(after, before);
    for (const [key, list] of due) {
      const unresolved = list.filter(unknownAfter);
      if (!unresolved.length) continue;
      // Preserve the allowance too, or an old occurrence resurfacing after
      // an incomplete prompt could be counted as the pending violation.
      if (prompt) append(accepted, old.get(key) ?? []);
      append(pending, unresolved);
      hidden += unresolved.length;
    }
  }
  return {
    diff: {
      added,
      ...(ask.length ? { ask } : {}),
      ...(ignored.length ? { ignored } : {}),
      advisory,
      uncertain,
      unknown: after.unknown,
      reuse: prompt ? [] : reuse(before, after),
    },
    pending,
    accepted,
    hidden,
  };
}

export function compare(before: Report, after: Report) {
  return reconcile(before, after).diff;
}
