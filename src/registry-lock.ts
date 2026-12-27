import path from "node:path";
import { z } from "zod";
import { readPlainUtf8, writeAtomic } from "./registry-files";
import { SAFE_RELEASE, SHA256, safeRelPath } from "./registry-index";

const lockedPackSchema = z
  .object({
    path: safeRelPath,
    dependency: z.string().min(1).max(128),
    version: z.string().min(1).max(128),
    files: z.record(safeRelPath, z.string().regex(SHA256)),
  })
  .strict();

const packsLockSchema = z
  .object({
    lockVersion: z.literal(1),
    release: z.string().min(1).max(128).regex(SAFE_RELEASE),
    url: z.string().url(),
    indexSha256: z.string().regex(SHA256),
    signature: z.string().min(1).max(256).optional(),
    packs: z.record(z.string().min(1), lockedPackSchema),
    consumers: z.record(
      z.string(),
      z
        .object({
          packageManager: z.enum([
            "npm",
            "pnpm",
            "yarn",
            "bun",
            "none",
            "ambiguous",
          ]),
          dependencies: z.record(
            z.string().min(1),
            z
              .object({
                version: z.string().min(1).nullable(),
                pack: z.string().min(1).nullable(),
              })
              .strict(),
          ),
        })
        .strict(),
    ),
  })
  .strict();

export type PacksLock = z.infer<typeof packsLockSchema>;
export const PACKS_LOCK_FILE = ".code-assist/packs-lock.json";

export function readPacksLock(root: string): PacksLock | undefined {
  const file = path.join(path.resolve(root), PACKS_LOCK_FILE);
  const text = readPlainUtf8(file);
  if (text === undefined) return undefined;
  return packsLockSchema.parse(JSON.parse(text));
}

export function writePacksLock(root: string, lock: PacksLock) {
  const file = path.join(path.resolve(root), PACKS_LOCK_FILE);
  writeAtomic(file, JSON.stringify(lock, null, 2) + "\n");
}
