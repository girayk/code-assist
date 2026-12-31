import { compare, major, valid } from "semver";
import { z } from "zod";
import { packIndexSchema, safeRelPath } from "./pack-index";

export const catalogTag = z
  .string()
  .regex(/^catalog-\d{4}\.\d{2}\.\d{2}\.(?:0|[1-9]\d{0,9})$/);
export const sourceCommit = z.string().regex(/^[a-f0-9]{40}$/);
const exact = z
  .string()
  .max(128)
  .refine((v) => valid(v) === v.split("+")[0]);
const companions = z.record(z.string().min(1), exact);
export const revisionEntry = packIndexSchema.shape.packs.element
  .extend({
    id: safeRelPath,
    dependency: z
      .string()
      .max(128)
      .regex(/^(?:@[A-Za-z0-9_.-]+\/)?[A-Za-z0-9_-][A-Za-z0-9_.-]*$/),
    name: z
      .string()
      .max(128)
      .regex(/^[a-z][a-z0-9-]*$/),
    version: exact,
    packVersion: exact.refine((v) => !v.includes("+")),
    minEngineVersion: exact,
    packFormat: z.number().int().positive(),
    commit: sourceCommit,
    requires: companions,
    releases: z.array(exact),
    releaseRequires: z.record(exact, companions),
  })
  .strict()
  .refine((e) => {
    const expected = new Set([
      e.path + "/pack.json",
      ...e.releases.map((v) => e.path + "/releases/" + v + ".json"),
    ]);
    return (
      e.id === e.path &&
      e.path === "npm/" + e.dependency + "/" + e.line &&
      e.line === "v" + major(e.version) &&
      expected.size === e.releases.length + 1 &&
      e.releases.every(
        (v) => v !== e.version && Object.hasOwn(e.releaseRequires, v),
      ) &&
      Object.keys(e.releaseRequires).length === e.releases.length &&
      expected.size === Object.keys(e.files).length &&
      Object.keys(e.files).every((f) => expected.has(f))
    );
  }, "Invalid revision identity, evidence or files");

export type RevisionEntry = z.infer<typeof revisionEntry>;
export const revisionKey = (entry: RevisionEntry) =>
  entry.id + "@" + entry.packVersion;
const revisionIndex = z
  .object({
    indexFormat: z.literal(2),
    release: catalogTag,
    commit: sourceCommit,
    packs: z.array(revisionEntry),
  })
  .strict();
export type RevisionIndex = z.infer<typeof revisionIndex>;
export function parseRevisionIndex(input: unknown): RevisionIndex {
  const index = revisionIndex.parse(input);
  const keys = new Set(index.packs.map(revisionKey));
  if (keys.size !== index.packs.length) throw Error("Duplicate pack revision");
  return index;
}

export function compatible(
  e: RevisionEntry,
  engineVersion: string,
  supportedPackFormat: number,
) {
  return (
    e.packFormat <= supportedPackFormat &&
    compare(engineVersion, e.minEngineVersion) >= 0
  );
}

export function evidenceRank(
  entry: RevisionEntry,
  target: Record<string, string>,
) {
  const version = target[entry.dependency];
  const matches = (requires: Record<string, string>) =>
    Object.entries(requires).every(([d, v]) => target[d] === v);
  if (entry.version === version && matches(entry.requires)) return 0;
  if (
    entry.releases.includes(version) &&
    matches(entry.releaseRequires[version])
  )
    return 1;
  return major(entry.version) === major(version) ? 2 : 3;
}

export function selectRevision(
  entries: RevisionEntry[],
  target: Record<string, string>,
  engineVersion: string,
  supportedPackFormat: number,
): RevisionEntry | undefined {
  return entries
    .filter(
      (e) =>
        valid(target[e.dependency]) &&
        compatible(e, engineVersion, supportedPackFormat),
    )
    .sort((a, b) => {
      const rank = evidenceRank(a, target),
        other = evidenceRank(b, target);
      if (rank !== other) return rank - other;
      if (rank === 3) {
        const tv = major(target[a.dependency]);
        const dist =
          Math.abs(major(a.version) - tv) - Math.abs(major(b.version) - tv);
        if (dist) return dist;
        if (major(a.version) !== major(b.version))
          return major(a.version) - major(b.version);
      }
      return (
        compare(b.packVersion, a.packVersion) ||
        compare(b.version, a.version) ||
        (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
      );
    })[0];
}
