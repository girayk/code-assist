import {
  createPublicKey,
  sign as cryptoSign,
  verify as cryptoVerify,
} from "node:crypto";
import { compare as compareSemver, major, valid } from "semver";
import { z } from "zod";

const SUPPORTED_PACK_FORMAT = 1;
const SAFE_RELEASE = /^[a-zA-Z0-9._-]+$/;
const SHA256 = /^[0-9a-f]{64}$/;

const safeRelPath = z
  .string()
  .min(1)
  .max(256)
  .refine(
    (p) =>
      !p.startsWith("/") &&
      !p.includes("\\") &&
      !p.split("/").some((part) => !part || part === "." || part === ".."),
    "Invalid relative pack path",
  );

const indexEntrySchema = z
  .object({
    name: z.string().min(1).max(128),
    ecosystem: z.literal("npm"),
    dependency: z.string().min(1).max(128),
    line: z.string().regex(/^v(?:0|[1-9][0-9]*)$/),
    version: z.string().min(1).max(128),
    releases: z.array(z.string().min(1).max(128)),
    requires: z.record(z.string().min(1), z.string().min(1)),
    pathExtensions: z.array(z.string().min(1).max(32)),
    documents: z.array(z.string().min(1).max(128)),
    path: safeRelPath,
    files: z.record(safeRelPath, z.string().regex(SHA256)),
  })
  .strict();

const packIndexSchema = z
  .object({
    indexFormat: z.literal(1),
    packFormat: z.number().int().positive(),
    minEngineVersion: z.string().min(1).max(64).optional(),
    release: z.string().min(1).max(128).regex(SAFE_RELEASE),
    commit: z.string().regex(/^[0-9a-f]{40}$/),
    packs: z.array(indexEntrySchema),
  })
  .strict();

export type PackIndexEntry = z.infer<typeof indexEntrySchema>;
export type PackIndex = z.infer<typeof packIndexSchema>;

export function signIndexText(indexText: string, privateKeyPem: string): string {
  return cryptoSign(null, Buffer.from(indexText, "utf8"), privateKeyPem).toString("base64") + "\n";
}

export function verifyIndexSignature(
  indexText: string,
  signatureBase64: string,
  publicKeyPem: string,
): boolean {
  const clean = signatureBase64.trim();
  if (!clean || !/^[A-Za-z0-9+/=]+$/.test(clean)) return false;
  try {
    const sig = Buffer.from(clean, "base64");
    if (sig.length !== 64) return false;
    const key = createPublicKey(publicKeyPem);
    if (key.asymmetricKeyType !== "ed25519") return false;
    return cryptoVerify(null, Buffer.from(indexText, "utf8"), key, sig);
  } catch {
    return false;
  }
}

function assertSafeRelease(
  release: string,
  indexSha256?: string,
  publicKey?: string,
) {
  if (!SAFE_RELEASE.test(release)) throw Error("Invalid pack release tag " + release);
  if (!indexSha256 && !publicKey)
    throw Error("Provide indexSha256 or an Ed25519 publicKey to verify the pack index");
  if (indexSha256 !== undefined && !SHA256.test(indexSha256))
    throw Error("Invalid index SHA-256 digest");
  if (publicKey !== undefined) {
    try {
      const key = createPublicKey(publicKey);
      if (key.asymmetricKeyType !== "ed25519")
        throw Error("Expected an Ed25519 public key");
    } catch {
      throw Error("Invalid Ed25519 public key");
    }
  }
}

export function selectIndexEntries(index: PackIndex, deps: Set<string>) {
  const selected: PackIndexEntry[] = [];
  const incompatible: PackIndexEntry[] = [];
  for (const entry of index.packs) {
    if (!deps.has(entry.dependency)) continue;
    for (const file of Object.keys(entry.files)) {
      if (!file.startsWith(entry.path + "/"))
        throw Error("Index file escapes pack path: " + file);
    }
    if (index.packFormat > SUPPORTED_PACK_FORMAT) incompatible.push(entry);
    else selected.push(entry);
  }
  return { selected, incompatible };
}

export function selectBestIndexEntries(
  candidates: PackIndexEntry[],
  targetVersion: string | undefined,
): PackIndexEntry[] {
  if (candidates.length <= 1) return candidates;
  const tv = targetVersion ? valid(targetVersion) : null;
  if (!tv) return candidates;
  const rank = (e: PackIndexEntry) => {
    if (e.version === tv) return 0;
    if (e.releases.includes(tv)) return 1;
    const ev = valid(e.version);
    if (ev && major(ev) === major(tv)) return 2;
    return 3;
  };
  const sorted = [...candidates].sort((a, b) => {
    const ra = rank(a),
      rb = rank(b);
    if (ra !== rb) return ra - rb;
    const av = valid(a.version),
      bv = valid(b.version);
    if (ra === 3 && av && bv) {
      const dist =
        Math.abs(major(av) - major(tv)) - Math.abs(major(bv) - major(tv));
      if (dist !== 0) return dist;
      const aBelow = compareSemver(av, tv) < 0,
        bBelow = compareSemver(bv, tv) < 0;
      if (aBelow !== bBelow) return aBelow ? -1 : 1;
    }
    if (av && bv) {
      const cmp = compareSemver(bv, av);
      if (cmp !== 0) return cmp;
    }
    return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
  });
  return [sorted[0]];
}

export {
  SUPPORTED_PACK_FORMAT,
  SAFE_RELEASE,
  SHA256,
  safeRelPath,
  packIndexSchema,
  assertSafeRelease,
};
