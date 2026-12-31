import path from "node:path";
import { valid } from "semver";
import { z } from "zod";
import type { ConsumerReleaseInfo } from "../engine";
import { readPlainUtf8, writeAtomic } from "./files";
import { SHA256, SUPPORTED_PACK_FORMAT } from "./pack-index";
import {
  catalogTag,
  compatible,
  evidenceRank,
  revisionEntry,
  revisionKey,
  selectRevision,
  sourceCommit,
  type RevisionIndex,
} from "./revision-index";
import type { CatalogPointer } from "./catalog-channel";

// Bundled with the engine. Never resolve a package in the consumer's workspace.
export const engineVersion: string = require("../../package.json").version;
export const REVISION_LOCK_FILE = ".code-assist/packs-lock.v2.json";
const consumer = z
  .object({
    packageManager: z.enum(["npm", "pnpm", "yarn", "bun", "none", "ambiguous"]),
    dependencies: z.record(
      z.string().min(1),
      z
        .object({ version: z.string().nullable(), pack: z.string().nullable() })
        .strict(),
    ),
  })
  .strict();
const lockSchema = z
  .object({
    lockVersion: z.literal(2),
    resolver: z
      .object({
        engineVersion: z.string().refine((v) => valid(v) === v),
        packFormat: z.number().int().positive(),
      })
      .strict(),
    release: catalogTag,
    commit: sourceCommit,
    channelUrl: z.string().url(),
    indexSha256: z.string().regex(SHA256),
    signature: z.string().min(1).max(256),
    packs: z.record(z.string(), revisionEntry),
    consumers: z.record(z.string(), consumer),
    incompatible: z.array(z.string()),
    unsupported: z.array(z.string()),
    unresolved: z.array(z.string()),
  })
  .strict();
export type RevisionLock = z.infer<typeof lockSchema>;
export function parseRevisionLock(input: unknown): RevisionLock {
  const lock = lockSchema.parse(input);
  const used = new Set<string>();
  for (const { dependencies } of Object.values(lock.consumers)) {
    for (const [dep, row] of Object.entries(dependencies)) {
      if (row.pack === null) continue;
      if (
        !valid(row.version) ||
        !Object.hasOwn(lock.packs, row.pack) ||
        lock.packs[row.pack].dependency !== dep
      )
        throw Error("Invalid revision binding for " + dep);
      used.add(row.pack);
    }
  }
  for (const [key, entry] of Object.entries(lock.packs))
    if (revisionKey(entry) !== key || !used.has(key))
      throw Error("Invalid locked revision " + key);
  return lock;
}

export function readRevisionLock(root: string): RevisionLock | undefined {
  const text = readPlainUtf8(path.join(path.resolve(root), REVISION_LOCK_FILE));
  return text === undefined ? undefined : parseRevisionLock(JSON.parse(text));
}
export function writeRevisionLock(root: string, lock: RevisionLock): void {
  writeAtomic(
    path.join(path.resolve(root), REVISION_LOCK_FILE),
    JSON.stringify(parseRevisionLock(lock), null, 2) + "\n",
  );
}

export function resolveRevisions(
  index: RevisionIndex,
  ref: CatalogPointer,
  channelUrl: string,
  signature: string,
  consumers: readonly ConsumerReleaseInfo[],
  resolver = { engineVersion, packFormat: SUPPORTED_PACK_FORMAT },
): RevisionLock {
  const packs: RevisionLock["packs"] = {},
    bindings: RevisionLock["consumers"] = Object.create(null);
  const unsupported = new Set<string>(),
    incompatible = new Set<string>(),
    unresolved = new Set<string>();
  for (const info of consumers) {
    const target: Record<string, string> = Object.create(null);
    for (const [dep, v] of Object.entries(info.dependencies))
      if (v && valid(v)) target[dep] = v;
    const dependencies: RevisionLock["consumers"][string]["dependencies"] =
      Object.create(null);
    for (const dep of Object.keys(info.dependencies).sort()) {
      const candidates = index.packs.filter((e) => e.dependency === dep);
      const picked = selectRevision(
        candidates,
        target,
        resolver.engineVersion,
        resolver.packFormat,
      );
      const key = picked ? revisionKey(picked) : null;
      dependencies[dep] = { version: target[dep] ?? null, pack: key };
      if (!candidates.length) unsupported.add(dep);
      else if (
        !candidates.some((e) =>
          compatible(e, resolver.engineVersion, resolver.packFormat),
        )
      )
        incompatible.add(dep);
      else if (!picked || evidenceRank(picked, target) > 1)
        unresolved.add(info.consumer + ":" + dep);
      if (picked && key) packs[key] = picked;
    }
    bindings[info.consumer] = {
      packageManager: info.packageManager,
      dependencies,
    };
  }
  return parseRevisionLock({
    lockVersion: 2,
    release: ref.release,
    commit: ref.commit,
    indexSha256: ref.indexSha256,
    resolver,
    channelUrl,
    signature,
    packs,
    consumers: bindings,
    unsupported: [...unsupported].sort(),
    incompatible: [...incompatible].sort(),
    unresolved: [...unresolved].sort(),
  });
}
