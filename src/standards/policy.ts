import type { MapRecord } from "../map-store";
import { emptyPolicy, type Policy } from "../policy";
import type { Pack } from "../pack";

// Says when a standard is on but the policy does not say what it applies to.
export function standardsBlindSpot(
  packs: readonly Pack[],
  policy: Policy | undefined,
): string[] {
  const std = policy?.standards;
  if (!std) return [];
  const on = (level: string | undefined) => !!level && level !== "off";
  const notes: string[] = [];
  for (const key of ["naming", "vocabulary"] as const)
    if (on(std[key]) && !policy.scope?.[key].length)
      notes.push(
        `standards.${key} is on but checks nothing: scope.${key} of .code-assist/policy.json is empty. Name the last word of the class names it applies to, for example ["service"], or "function".`,
      );
  if (
    on(std.ownerReturn) &&
    !policy.map?.repositorySuffixes?.length &&
    !packs.some((p) => p.rawSql?.some((r) => r.repositoryBases?.length))
  )
    notes.push(
      "standards.ownerReturn is on but checks nothing: no pack of this project describes a repository class. Name the ending of your repository classes in map.repositorySuffixes of .code-assist/policy.json.",
    );
  return notes;
}

const lastWord = (name: string) => /[A-Z][a-z0-9]*$/.exec(name)?.[0];

// A first policy from what the project map shows. The owner reviews the file.
export function draftPolicy(records: readonly MapRecord[] = []): Policy {
  const entities = records.filter((r) => r.kind === "entity");
  const repos = records.filter((r) => r.kind === "repository");
  const methods = records.filter((r) => r.kind === "method");
  const names = new Set(entities.map((e) => e.name));
  const count = (list: readonly (string | undefined)[], least: number) => {
    const seen = new Map<string, number>();
    for (const x of list) if (x) seen.set(x, (seen.get(x) ?? 0) + 1);
    return [...seen]
      .filter(([, n]) => n >= least)
      .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
      .map(([x]) => x);
  };
  const repositorySuffixes = count(
    repos.map((r) => lastWord(r.name)),
    2,
  );
  const entityFileSuffixes = count(
    entities
      .filter((e) => e.source !== "convention")
      .map((e) => /[^/](\.[a-z][a-z0-9-]*)\.[cm]?[jt]sx?$/i.exec(e.file)?.[1]),
    2,
  );
  const returned = new Set(methods.flatMap((m) => m.returns.entity ?? []));
  const entitySuffixes = count(
    [...returned].map((name) => {
      const end = lastWord(name);
      return end && names.has(name.slice(0, -end.length)) ? end : undefined;
    }),
    2,
  );
  // The class kinds with the most methods that the project names itself
  const kinds = new Map<string, Set<string>>();
  for (const m of methods) {
    const end = m.container && !m.framework && lastWord(m.container);
    if (!end || end === m.container || names.has(m.container!)) continue;
    kinds.set(end, (kinds.get(end) ?? new Set()).add(m.file + m.container));
  }
  const scope = count(
    [...kinds].flatMap(([end, classes]) => [...classes].map(() => end)),
    3,
  )
    .slice(0, 3)
    .map((x) => x.toLowerCase());
  const map = {
    ...(entityFileSuffixes.length ? { entityFileSuffixes } : {}),
    ...(repositorySuffixes.length ? { repositorySuffixes } : {}),
    ...(entitySuffixes.length ? { entitySuffixes } : {}),
  };
  return emptyPolicy(
    entities.map((e) => e.singular),
    { scope, ...(Object.keys(map).length ? { map } : {}) },
  );
}
