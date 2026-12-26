import { createPublicKey, sign as cryptoSign, verify as cryptoVerify } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import ignore from "ignore";
import { compare as compareSemver, major, valid } from "semver";
import { z } from "zod";
import type { ConsumerReleaseInfo } from "./engine";
import { renderGuide, renderTopicGuides } from "./guide";
import { hash } from "./model";
import { loadPackEntries, loadPackEntry, Pack } from "./pack";

const SUPPORTED_PACK_FORMAT = 1;
const SAFE_RELEASE = /^[a-zA-Z0-9._-]+$/;
const SHA256 = /^[0-9a-f]{64}$/;

export const DEFAULT_REGISTRY = {
  url: "https://raw.githubusercontent.com/girayk/code-assist-packs/v2026.12.25",
  release: "v2026.12.25",
  indexSha256:
    "461e78456168b0797fde0a91824b5089961909c00a61cc2cde19f4135e947ed1",
  publicKey:
    "-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAad0yYmukvJwkY+lubJuk8stbLf3mXWAfBhXO3vCbgJ8=\n-----END PUBLIC KEY-----\n",
} as const;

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

export type SyncOptions = {
  root: string;
  baseUrl: string;
  release: string;
  indexSha256?: string;
  publicKey?: string;
  cacheDir?: string;
  offline?: boolean;
  timeoutMs?: number;
};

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

export type SyncResult = {
  release: string;
  cacheDir: string;
  downloaded: string[];
  cached: string[];
  missing: string[];
  incompatible: string[];
};

export function cacheRoot(override?: string) {
  if (override) return path.resolve(override);
  if (process.env.CODE_ASSIST_PACK_CACHE)
    return path.resolve(process.env.CODE_ASSIST_PACK_CACHE);
  if (process.platform === "win32") {
    const base = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
    return path.join(base, "code-assist", "packs");
  }
  const base = process.env.XDG_CACHE_HOME || path.join(os.homedir(), ".cache");
  return path.join(base, "code-assist", "packs");
}

function assertSafeBaseUrl(raw: string) {
  const url = new URL(raw);
  const local = url.hostname === "127.0.0.1" || url.hostname === "localhost";
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local))
    throw Error("Registry URL must use https:// (or loopback http:// for testing)");
  return raw.replace(/\/+$/, "");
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

function readPlainUtf8(file: string): string | undefined {
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return undefined;
  if (!stat.isFile()) throw Error("Refusing non-regular file " + file);
  return fs.readFileSync(file, "utf8");
}

function writeAtomic(target: string, content: string) {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const tmp = `${target}.tmp-${process.pid}-${Math.random().toString(16).slice(2)}`;
  try {
    fs.writeFileSync(tmp, content, "utf8");
    fs.renameSync(tmp, target);
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  }
}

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

const MANIFEST_NAMES = new Set([
  "package.json",
  "package-lock.json",
  "pnpm-lock.yaml",
  "yarn.lock",
  "bun.lock",
]);

export function readManifestFiles(root: string): Record<string, string> {
  const out: Record<string, string> = {};
  const guards: ((rel: string) => boolean)[] = [];
  function visit(rel: string) {
    const abs = path.join(root, rel);
    const prefix = rel ? rel + "/" : "";
    const gi = readPlainUtf8(path.join(abs, ".gitignore"));
    if (gi !== undefined) {
      const matcher = ignore().add(gi);
      guards.push((candidate) => matcher.ignores(candidate.slice(prefix.length)));
    }
    const addedGuard = gi !== undefined;
    try {
      for (const ent of fs.readdirSync(abs, { withFileTypes: true }).sort((a, b) =>
        a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
      )) {
        if (
          ent.isSymbolicLink() ||
          ent.name === "node_modules" ||
          ent.name === ".git" ||
          ent.name === ".code-assist"
        )
          continue;
        const nextRel = prefix + ent.name;
        if (guards.some((g) => g(nextRel + (ent.isDirectory() ? "/" : ""))))
          continue;
        if (ent.isDirectory()) {
          visit(nextRel);
        } else if (ent.isFile() && MANIFEST_NAMES.has(ent.name)) {
          const full = path.join(root, nextRel);
          const st = fs.lstatSync(full);
          if (!st.isFile() || st.size > 16 * 1024 * 1024) continue;
          out[nextRel] = fs.readFileSync(full, "utf8");
        }
      }
    } finally {
      if (addedGuard) guards.pop();
    }
  }
  visit("");
  return out;
}

export function discoverDependencies(root: string): Set<string> {
  const deps = new Set<string>();
  const guards: ((rel: string) => boolean)[] = [];
  function visit(rel: string) {
    const abs = path.join(root, rel);
    const prefix = rel ? rel + "/" : "";
    const gi = readPlainUtf8(path.join(abs, ".gitignore"));
    if (gi !== undefined) {
      const matcher = ignore().add(gi);
      guards.push((candidate) => matcher.ignores(candidate.slice(prefix.length)));
    }
    const addedGuard = gi !== undefined;
    try {
      for (const ent of fs.readdirSync(abs, { withFileTypes: true }).sort((a, b) =>
        a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
      )) {
        if (
          ent.isSymbolicLink() ||
          ent.name === "node_modules" ||
          ent.name === ".git" ||
          ent.name === ".code-assist"
        )
          continue;
        const nextRel = prefix + ent.name;
        if (guards.some((g) => g(nextRel + (ent.isDirectory() ? "/" : ""))))
          continue;
        if (ent.isDirectory()) {
          visit(nextRel);
        } else if (ent.isFile() && ent.name === "package.json") {
          const text = readPlainUtf8(path.join(root, nextRel));
          if (!text) continue;
          let pkg: unknown;
          try {
            pkg = JSON.parse(text);
          } catch {
            continue;
          }
          if (!pkg || typeof pkg !== "object" || Array.isArray(pkg)) continue;
          const rec = pkg as Record<string, unknown>;
          for (const field of [
            "dependencies",
            "devDependencies",
            "peerDependencies",
            "optionalDependencies",
          ]) {
            const section = rec[field];
            if (!section || typeof section !== "object" || Array.isArray(section))
              continue;
            for (const name of Object.keys(section as Record<string, unknown>))
              deps.add(name);
          }
        }
      }
    } finally {
      if (addedGuard) guards.pop();
    }
  }
  visit("");
  return deps;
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

async function fetchText(url: string, deadline: number): Promise<string> {
  const remaining = deadline - Date.now();
  if (remaining <= 0) throw Error("Pack sync timed out");
  const parsed = new URL(url);
  const headers: Record<string, string> = {};
  const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
  if (
    token &&
    parsed.protocol === "https:" &&
    (parsed.hostname === "raw.githubusercontent.com" ||
      parsed.hostname === "github.com")
  ) {
    headers.Authorization = `Bearer ${token}`;
  }
  const signal = AbortSignal.timeout(remaining);
  let response = await fetch(url, { headers, signal });
  // GitHub answers 404 for a public file when the token is expired or limited
  // to other repositories. The file may still be readable without it.
  if (headers.Authorization && [401, 403, 404].includes(response.status))
    response = await fetch(url, { signal });
  if (!response.ok)
    throw Error(`Failed to fetch ${url} (HTTP ${response.status})`);
  return response.text();
}

type CacheTarget = {
  name: string;
  path: string;
  files: Record<string, string>;
};

function githubReleaseAssetUrl(baseUrl: string, asset: string): string | undefined {
  const m =
    /^https:\/\/raw\.githubusercontent\.com\/([^/]+)\/([^/]+)\/([^/]+)\/?$/.exec(
      baseUrl,
    );
  if (!m) return undefined;
  return `https://github.com/${m[1]}/${m[2]}/releases/download/${m[3]}/${asset}`;
}

// The index and its signature must come from the same place: a file at the tag
// can differ from the signed file of the release.
async function fetchIndex(
  baseUrl: string,
  indexSha256: string | undefined,
  publicKey: string | undefined,
  deadline: number,
): Promise<{ indexText: string; sigText?: string }> {
  const load = async (url: (asset: string) => string) => {
    const indexText = await fetchText(url("index.json"), deadline);
    if (indexSha256 && hash(indexText) !== indexSha256)
      throw Error("Downloaded pack index digest mismatch");
    if (!publicKey) return { indexText };
    const sigText = await fetchText(url("index.json.sig"), deadline);
    if (!verifyIndexSignature(indexText, sigText, publicKey))
      throw Error("Downloaded pack index Ed25519 signature verification failed");
    return { indexText, sigText };
  };
  const plain = (asset: string) => `${baseUrl}/${asset}`;
  if (!githubReleaseAssetUrl(baseUrl, "index.json")) return load(plain);
  try {
    return await load((asset) => githubReleaseAssetUrl(baseUrl, asset)!);
  } catch (err) {
    // Keep the reason of the release when the tag has no usable index either.
    return load(plain).catch(() => {
      throw err;
    });
  }
}

async function loadOrFetchIndex(
  baseUrl: string,
  release: string,
  indexSha256: string | undefined,
  publicKey: string | undefined,
  releaseDir: string,
  offline: boolean,
  deadline: number,
): Promise<{ index: PackIndex; indexSha256: string; signature?: string }> {
  const indexPath = path.join(releaseDir, "index.json");
  const sigPath = path.join(releaseDir, "index.json.sig");
  let indexText = readPlainUtf8(indexPath);
  let sigText = publicKey ? readPlainUtf8(sigPath) : undefined;
  if (indexText !== undefined && (!publicKey || sigText !== undefined)) {
    if (indexSha256 && hash(indexText) !== indexSha256)
      throw Error("Cached pack index digest mismatch. Clear cache or re-sync.");
    if (publicKey && (!sigText || !verifyIndexSignature(indexText, sigText, publicKey)))
      throw Error("Cached pack index signature mismatch. Clear cache or re-sync.");
  } else {
    if (offline)
      throw Error("Pinned pack index is not cached and offline mode is enabled");
    ({ indexText, sigText } = await fetchIndex(
      baseUrl,
      indexSha256,
      publicKey,
      deadline,
    ));
    if (sigText) writeAtomic(sigPath, sigText.trim() + "\n");
    writeAtomic(indexPath, indexText);
  }
  const index = packIndexSchema.parse(JSON.parse(indexText));
  if (index.release !== release)
    throw Error(
      `Pack index release mismatch: expected ${release}, got ${index.release}`,
    );
  return {
    index,
    indexSha256: hash(indexText),
    ...(sigText ? { signature: sigText.trim() } : {}),
  };
}

async function ensurePacksInCache(
  baseUrl: string,
  releaseDir: string,
  targets: CacheTarget[],
  offline: boolean,
  deadline: number,
) {
  const packsDir = path.join(releaseDir, "packs");
  const guidesDir = path.join(releaseDir, "guides");
  const downloaded: string[] = [];
  const cached: string[] = [];
  const missing: string[] = [];

  for (const entry of targets) {
    for (const file of Object.keys(entry.files)) {
      if (!file.startsWith(entry.path + "/"))
        throw Error("Index file escapes pack path: " + file);
    }
    const fileList = Object.entries(entry.files).sort(([a], [b]) =>
      a < b ? -1 : a > b ? 1 : 0,
    );
    let allCached = true;
    for (const [rel, expected] of fileList) {
      const existing = readPlainUtf8(path.join(packsDir, rel));
      if (existing === undefined) {
        allCached = false;
        break;
      }
      if (hash(existing) !== expected)
        throw Error("Cached pack file digest mismatch: " + rel);
    }
    if (allCached) {
      cached.push(entry.name);
    } else if (offline) {
      missing.push(entry.name);
      continue;
    } else {
      const fetched: [string, string][] = [];
      for (const [rel, expected] of fileList) {
        const content = await fetchText(`${baseUrl}/${rel}`, deadline);
        if (hash(content) !== expected)
          throw Error("Downloaded pack file digest mismatch: " + rel);
        fetched.push([rel, content]);
      }
      for (const [rel, content] of fetched) {
        writeAtomic(path.join(packsDir, rel), content);
      }
      downloaded.push(entry.name);
    }
    if (!fs.existsSync(path.join(packsDir, entry.path, "pack.json")))
      throw Error(
        `Locked pack ${entry.name} is not cached. Run "cli.cjs sync" (or "init") first.`,
      );
    const loaded = loadPackEntry(packsDir, entry.path);
    const guidePath = path.join(guidesDir, loaded.pack.name + ".md");
    const guideText = renderGuide(loaded.pack);
    if (readPlainUtf8(guidePath) !== guideText) writeAtomic(guidePath, guideText);
    const topicGuides = renderTopicGuides(loaded.pack);
    const topicDir = path.join(guidesDir, loaded.pack.name);
    const topicNames = Object.keys(topicGuides).sort();
    if (topicNames.length) {
      for (const topic of topicNames) {
        const topicPath = path.join(topicDir, topic + ".md");
        if (readPlainUtf8(topicPath) !== topicGuides[topic])
          writeAtomic(topicPath, topicGuides[topic]);
      }
      if (fs.existsSync(topicDir)) {
        const expected = new Set(topicNames.map((t) => t + ".md"));
        for (const existing of fs.readdirSync(topicDir)) {
          if (existing.endsWith(".md") && !expected.has(existing))
            fs.rmSync(path.join(topicDir, existing), { force: true });
        }
      }
    } else if (fs.existsSync(topicDir)) {
      fs.rmSync(topicDir, { recursive: true, force: true });
    }
  }
  return { downloaded, cached, missing };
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

export async function syncPacks(options: SyncOptions): Promise<SyncResult> {
  const baseUrl = assertSafeBaseUrl(options.baseUrl);
  assertSafeRelease(options.release, options.indexSha256, options.publicKey);
  const deadline = Date.now() + (options.timeoutMs ?? 10000);
  const releaseDir = path.join(cacheRoot(options.cacheDir), options.release);
  const { index } = await loadOrFetchIndex(
    baseUrl,
    options.release,
    options.indexSha256,
    options.publicKey,
    releaseDir,
    !!options.offline,
    deadline,
  );
  const deps = discoverDependencies(path.resolve(options.root));
  const { selected, incompatible } = selectIndexEntries(index, deps);
  const { downloaded, cached, missing } = await ensurePacksInCache(
    baseUrl,
    releaseDir,
    selected,
    !!options.offline,
    deadline,
  );
  return {
    release: options.release,
    cacheDir: releaseDir,
    downloaded,
    cached,
    missing,
    incompatible: incompatible.map((e) => e.name),
  };
}

export async function syncFromLock(options: {
  lock: PacksLock;
  cacheDir?: string;
  offline?: boolean;
  timeoutMs?: number;
}): Promise<SyncResult> {
  const { lock } = options;
  const baseUrl = assertSafeBaseUrl(lock.url);
  assertSafeRelease(lock.release, lock.indexSha256);
  const deadline = Date.now() + (options.timeoutMs ?? 10000);
  const releaseDir = path.join(cacheRoot(options.cacheDir), lock.release);
  const targets: CacheTarget[] = Object.entries(lock.packs)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([name, entry]) => ({ name, path: entry.path, files: entry.files }));
  const { downloaded, cached, missing } = await ensurePacksInCache(
    baseUrl,
    releaseDir,
    targets,
    !!options.offline,
    deadline,
  );
  return {
    release: lock.release,
    cacheDir: releaseDir,
    downloaded,
    cached,
    missing,
    incompatible: [],
  };
}

export type InitOptions = SyncOptions & {
  consumers: ConsumerReleaseInfo[];
  autoSync?: boolean;
  preferLatest?: boolean;
  discoverLatest?: (
    baseUrl: string,
    currentRelease: string,
    deadline: number,
  ) => Promise<string>;
};

export async function initProject(options: InitOptions) {
  const root = path.resolve(options.root);
  const initialUrl = assertSafeBaseUrl(options.baseUrl);
  assertSafeRelease(options.release, options.indexSha256, options.publicKey);
  const deadline = Date.now() + (options.timeoutMs ?? 10000);
  let activeUrl = initialUrl;
  let activeRelease = options.release;
  let releaseDir = path.join(cacheRoot(options.cacheDir), activeRelease);
  let loaded: Awaited<ReturnType<typeof loadOrFetchIndex>> | undefined;
  let fallback: string | undefined;

  if (options.preferLatest && !options.offline && options.publicKey) {
    let wanted = "the newest release";
    try {
      const discover = options.discoverLatest ?? discoverLatestRelease;
      const latest = await discover(
        initialUrl,
        options.release,
        Math.min(deadline, Date.now() + 4000),
      );
      if (latest && latest !== options.release && SAFE_RELEASE.test(latest)) {
        wanted = latest;
        const candidateUrl = assertSafeBaseUrl(
          deriveReleaseUrl(initialUrl, options.release, latest),
        );
        const candidateDir = path.join(cacheRoot(options.cacheDir), latest);
        loaded = await loadOrFetchIndex(
          candidateUrl,
          latest,
          undefined,
          options.publicKey,
          candidateDir,
          false,
          deadline,
        );
        activeUrl = candidateUrl;
        activeRelease = latest;
        releaseDir = candidateDir;
      }
    } catch (err) {
      // Use the pinned release when offline, unreachable, or unsigned, and say so.
      fallback = `Used the built-in release ${options.release} because ${wanted} could not be loaded: ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  const { index, indexSha256: verifiedSha256, signature } =
    loaded ??
    (await loadOrFetchIndex(
      activeUrl,
      activeRelease,
      options.indexSha256,
      options.publicKey,
      releaseDir,
      !!options.offline,
      deadline,
    ));

  const byDep = new Map<string, PackIndexEntry[]>();
  for (const entry of index.packs) {
    const list = byDep.get(entry.dependency) ?? [];
    list.push(entry);
    byDep.set(entry.dependency, list);
  }

  const chosenByName = new Map<string, PackIndexEntry>();
  const incompatible = new Set<string>();
  const unsupported = new Set<string>();
  const lockConsumers: PacksLock["consumers"] = {};

  for (const info of options.consumers) {
    const depRows: PacksLock["consumers"][string]["dependencies"] = {};
    for (const [dep, ver] of Object.entries(info.dependencies).sort(([a], [b]) =>
      a < b ? -1 : a > b ? 1 : 0,
    )) {
      const candidates = byDep.get(dep);
      if (!candidates?.length) {
        unsupported.add(dep);
        continue;
      }
      if (index.packFormat > SUPPORTED_PACK_FORMAT) {
        for (const c of candidates) incompatible.add(c.name);
        continue;
      }
      const picked = selectBestIndexEntries(candidates, ver);
      for (const p of picked) chosenByName.set(p.name, p);
      depRows[dep] = {
        version: ver ?? null,
        pack: picked.length === 1 ? picked[0].name : picked.map((p) => p.name).join(","),
      };
    }
    lockConsumers[info.consumer] = {
      packageManager: info.packageManager,
      dependencies: depRows,
    };
  }

  const targets = [...chosenByName.values()].sort((a, b) =>
    a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
  );
  const { downloaded, cached, missing } = await ensurePacksInCache(
    activeUrl,
    releaseDir,
    targets,
    !!options.offline,
    deadline,
  );

  const lockPacks: PacksLock["packs"] = {};
  for (const entry of targets) {
    if (missing.includes(entry.name)) continue;
    lockPacks[entry.name] = {
      path: entry.path,
      dependency: entry.dependency,
      version: entry.version,
      files: entry.files,
    };
  }
  const lock: PacksLock = {
    lockVersion: 1,
    release: activeRelease,
    url: activeUrl,
    indexSha256: verifiedSha256,
    ...(signature ? { signature } : {}),
    packs: lockPacks,
    consumers: lockConsumers,
  };
  writePacksLock(root, lock);

  const configPath = path.join(root, ".code-assist/config.json");
  let configCreated = false;
  if (!fs.existsSync(configPath)) {
    const isDefaultRepo = activeUrl.startsWith(
      "https://raw.githubusercontent.com/girayk/code-assist-packs/",
    );
    const isDefault =
      (!options.publicKey || options.publicKey === DEFAULT_REGISTRY.publicKey) &&
      ((activeUrl === DEFAULT_REGISTRY.url &&
        activeRelease === DEFAULT_REGISTRY.release &&
        verifiedSha256 === DEFAULT_REGISTRY.indexSha256) ||
        (isDefaultRepo && !!signature));
    const configObj = {
      enabled: true,
      documentation: true,
      registry: isDefault
        ? { autoSync: !!options.autoSync }
        : {
            url: activeUrl,
            release: activeRelease,
            ...(options.publicKey
              ? { publicKey: options.publicKey }
              : { indexSha256: verifiedSha256 }),
            autoSync: !!options.autoSync,
          },
    };
    writeAtomic(configPath, JSON.stringify(configObj, null, 2) + "\n");
    configCreated = true;
  }

  return {
    configCreated,
    lockFile: PACKS_LOCK_FILE,
    release: activeRelease,
    ...(fallback ? { fallback } : {}),
    cacheDir: releaseDir,
    packs: Object.keys(lockPacks),
    downloaded,
    cached,
    missing,
    incompatible: [...incompatible].sort(),
    unsupported: [...unsupported].sort(),
    consumers: lockConsumers,
  };
}

export function loadLockedPacks(
  lock: PacksLock,
  cacheDir?: string,
): {
  lock: PacksLock;
  packs: Pack[];
  guidesDir: string;
  guideHashes: Record<string, string>;
} {
  assertSafeRelease(lock.release, lock.indexSha256);
  const releaseDir = path.join(cacheRoot(cacheDir), lock.release);
  const packsDir = path.join(releaseDir, "packs");
  const guidesDir = path.join(releaseDir, "guides");
  const packs: Pack[] = [];
  const guideHashes: Record<string, string> = {};
  for (const [name, entry] of Object.entries(lock.packs).sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  )) {
    for (const file of Object.keys(entry.files)) {
      if (!file.startsWith(entry.path + "/"))
        throw Error("Locked file escapes pack path: " + file);
    }
    if (!fs.existsSync(path.join(packsDir, entry.path, "pack.json")))
      throw Error(
        `Locked pack ${name} is not cached. Run "cli.cjs sync" (or "init") first.`,
      );
    const loaded = loadPackEntry(packsDir, entry.path);
    if (loaded.pack.name !== name)
      throw Error(`Locked pack name mismatch: expected ${name}, got ${loaded.pack.name}`);
    const expectedFiles = Object.keys(entry.files).sort();
    if (
      loaded.files.length !== expectedFiles.length ||
      loaded.files.some((f, i) => f !== expectedFiles[i])
    )
      throw Error("Cached pack file list mismatch: " + name);
    for (const [rel, expected] of Object.entries(entry.files)) {
      const content = readPlainUtf8(path.join(packsDir, rel));
      if (content === undefined || hash(content) !== expected)
        throw Error("Cached pack file digest mismatch: " + rel);
    }
    packs.push(loaded.pack);
    guideHashes[name] = hash(renderGuide(loaded.pack));
  }
  return { lock, packs, guidesDir, guideHashes };
}

export type PackUpdateStatus = {
  checkedAt: string;
  lockedRelease: string;
  latestRelease: string;
  latestUrl: string;
  updatedPacks: string[];
  newPacks: string[];
  hasUpdate: boolean;
};

const PACK_UPDATE_STATE_FILE = ".code-assist/state/pack-update.json";

export function packUpdateStatusPath(root: string): string {
  return path.join(root, PACK_UPDATE_STATE_FILE);
}

export function readPackUpdateStatus(root: string): PackUpdateStatus | null {
  try {
    const raw = readPlainUtf8(packUpdateStatusPath(root));
    if (!raw) return null;
    const obj = JSON.parse(raw) as Partial<PackUpdateStatus>;
    if (
      typeof obj.checkedAt !== "string" ||
      typeof obj.lockedRelease !== "string" ||
      typeof obj.latestRelease !== "string" ||
      typeof obj.latestUrl !== "string" ||
      !Array.isArray(obj.updatedPacks) ||
      !Array.isArray(obj.newPacks) ||
      typeof obj.hasUpdate !== "boolean"
    ) {
      return null;
    }
    return obj as PackUpdateStatus;
  } catch {
    return null;
  }
}

export function writePackUpdateStatus(
  root: string,
  status: PackUpdateStatus,
): void {
  try {
    writeAtomic(
      packUpdateStatusPath(root),
      JSON.stringify(status, null, 2) + "\n",
    );
  } catch {
    // Best-effort state cache write
  }
}

export function isPackUpdateDue(
  status: PackUpdateStatus | null,
  autoUpdateHours: number,
  now = Date.now(),
): boolean {
  if (!Number.isFinite(autoUpdateHours) || autoUpdateHours <= 0) return false;
  if (!status?.checkedAt) return true;
  const ts = Date.parse(status.checkedAt);
  if (!Number.isFinite(ts)) return true;
  return now - ts >= autoUpdateHours * 3_600_000;
}

export function deriveReleaseUrl(
  currentUrl: string,
  currentRelease: string,
  nextRelease: string,
): string {
  const clean = currentUrl.replace(/\/+$/, "");
  if (clean.endsWith("/" + currentRelease)) {
    return clean.slice(0, -currentRelease.length) + nextRelease;
  }
  const gh =
    /^https:\/\/raw\.githubusercontent\.com\/([^/]+)\/([^/]+)\/[^/]+$/.exec(
      clean,
    );
  if (gh) return `https://raw.githubusercontent.com/${gh[1]}/${gh[2]}/${nextRelease}`;
  return clean;
}

function githubLatestReleaseUrl(baseUrl: string): string | undefined {
  const m =
    /^https:\/\/raw\.githubusercontent\.com\/([^/]+)\/([^/]+)\/[^/]+\/?$/.exec(
      baseUrl,
    );
  if (!m) return undefined;
  return `https://github.com/${m[1]}/${m[2]}/releases/latest`;
}

/**
 * Compares dated pack tags such as `v2026.12.18.13` by number. A tag in another
 * form is never newer, so an unknown tag cannot lead to older packs.
 */
export function isNewerRelease(candidate: string, current: string): boolean {
  const parts = (tag: string) =>
    /^v\d+(\.\d+)*$/.test(tag) ? tag.slice(1).split(".").map(Number) : null;
  const a = parts(candidate),
    b = parts(current);
  if (!a || !b) return false;
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0);
    if (diff !== 0) return diff > 0;
  }
  return false;
}

// The release that this engine was built with, when it is newer.
function builtInRelease(baseUrl: string, currentRelease: string): string {
  return baseUrl.startsWith(
    "https://raw.githubusercontent.com/girayk/code-assist-packs/",
  ) && isNewerRelease(DEFAULT_REGISTRY.release, currentRelease)
    ? DEFAULT_REGISTRY.release
    : currentRelease;
}

export async function discoverLatestRelease(
  baseUrl: string,
  currentRelease: string,
  deadline: number,
): Promise<string> {
  const latestUrl = githubLatestReleaseUrl(baseUrl);
  if (latestUrl) {
    try {
      const remaining = deadline - Date.now();
      if (remaining > 0) {
        const res = await fetch(latestUrl, {
          method: "HEAD",
          redirect: "manual",
          signal: AbortSignal.timeout(remaining),
        });
        const loc = res.headers.get("location") ?? "";
        const m = /\/releases\/tag\/([^/?#]+)$/.exec(loc);
        // GitHub's "latest" can be older than the release in use.
        if (
          m &&
          SAFE_RELEASE.test(m[1]) &&
          !isNewerRelease(currentRelease, m[1])
        )
          return m[1];
      }
    } catch {
      // Fall back to bundled default release when offline or unreachable.
    }
  }
  return builtInRelease(baseUrl, currentRelease);
}

export function diffProjectPacks(
  lock: PacksLock,
  nextIndex: PackIndex,
  consumers?: readonly ConsumerReleaseInfo[],
): { updatedPacks: string[]; newPacks: string[] } {
  const byName = new Map<string, PackIndexEntry>();
  const byDep = new Map<string, PackIndexEntry[]>();
  for (const entry of nextIndex.packs) {
    byName.set(entry.name, entry);
    const list = byDep.get(entry.dependency) ?? [];
    list.push(entry);
    byDep.set(entry.dependency, list);
  }
  const updated = new Set<string>();
  const added = new Set<string>();

  const sameFiles = (
    a: Record<string, string>,
    b: Record<string, string>,
  ): boolean => {
    const ka = Object.keys(a).sort();
    const kb = Object.keys(b).sort();
    if (ka.length !== kb.length) return false;
    return ka.every((k, i) => k === kb[i] && a[k] === b[k]);
  };

  for (const [name, locked] of Object.entries(lock.packs)) {
    const next = byName.get(name);
    if (!next) continue;
    if (
      next.version !== locked.version ||
      !sameFiles(locked.files, next.files)
    ) {
      updated.add(name);
    }
  }

  if (consumers?.length && nextIndex.packFormat <= SUPPORTED_PACK_FORMAT) {
    for (const info of consumers) {
      for (const [dep, ver] of Object.entries(info.dependencies)) {
        const candidates = byDep.get(dep);
        if (!candidates?.length) continue;
        const picked = selectBestIndexEntries(candidates, ver);
        for (const p of picked) {
          if (!lock.packs[p.name]) added.add(p.name);
        }
      }
    }
  }

  return {
    updatedPacks: [...updated].sort(),
    newPacks: [...added].sort(),
  };
}

export async function checkPackUpdates(options: {
  root: string;
  consumers?: readonly ConsumerReleaseInfo[];
  publicKey?: string;
  cacheDir?: string;
  timeoutMs?: number;
  offline?: boolean;
  candidateRelease?: string;
  candidateUrl?: string;
  candidateIndexSha256?: string;
}): Promise<PackUpdateStatus | null> {
  const lock = readPacksLock(options.root);
  if (!lock) return null;
  const deadline = Date.now() + (options.timeoutMs ?? 15000);
  const candidateRelease =
    options.candidateRelease ??
    (options.offline
      ? builtInRelease(lock.url, lock.release)
      : await discoverLatestRelease(lock.url, lock.release, deadline));
  const publicKey = options.publicKey ?? DEFAULT_REGISTRY.publicKey;
  const candidateUrl =
    options.candidateUrl ??
    deriveReleaseUrl(lock.url, lock.release, candidateRelease);
  const indexSha256 =
    options.candidateIndexSha256 ??
    (candidateRelease === DEFAULT_REGISTRY.release &&
    candidateUrl === DEFAULT_REGISTRY.url
      ? DEFAULT_REGISTRY.indexSha256
      : undefined);
  assertSafeRelease(candidateRelease, indexSha256, publicKey);
  assertSafeBaseUrl(candidateUrl);

  const checkedAt = new Date().toISOString();
  if (candidateRelease === lock.release) {
    const status: PackUpdateStatus = {
      checkedAt,
      lockedRelease: lock.release,
      latestRelease: lock.release,
      latestUrl: lock.url,
      updatedPacks: [],
      newPacks: [],
      hasUpdate: false,
    };
    writePackUpdateStatus(options.root, status);
    return status;
  }

  const releaseDir = path.join(cacheRoot(options.cacheDir), candidateRelease);
  const { index } = await loadOrFetchIndex(
    candidateUrl,
    candidateRelease,
    indexSha256,
    publicKey,
    releaseDir,
    !!options.offline,
    deadline,
  );
  const { updatedPacks, newPacks } = diffProjectPacks(
    lock,
    index,
    options.consumers,
  );
  const status: PackUpdateStatus = {
    checkedAt,
    lockedRelease: lock.release,
    latestRelease: candidateRelease,
    latestUrl: candidateUrl,
    updatedPacks,
    newPacks,
    hasUpdate: updatedPacks.length > 0 || newPacks.length > 0,
  };
  writePackUpdateStatus(options.root, status);
  return status;
}

export function loadCachedPacks(
  releaseDir: string,
  indexSha256?: string,
  publicKey?: string,
): {
  index: PackIndex;
  packs: Pack[];
  guidesDir: string;
  guideHashes: Record<string, string>;
} {
  if (!indexSha256 && !publicKey)
    throw Error("Provide indexSha256 or publicKey to load cached packs");
  if (indexSha256 !== undefined && !SHA256.test(indexSha256))
    throw Error("Invalid index SHA-256 digest");
  const indexPath = path.join(releaseDir, "index.json");
  const indexText = readPlainUtf8(indexPath);
  if (indexText === undefined)
    throw Error("Cached pack index not found. Run sync first.");
  if (indexSha256 && hash(indexText) !== indexSha256)
    throw Error("Cached pack index digest mismatch");
  if (publicKey) {
    const sigText = readPlainUtf8(path.join(releaseDir, "index.json.sig"));
    if (!sigText || !verifyIndexSignature(indexText, sigText, publicKey))
      throw Error("Cached pack index signature mismatch");
  }
  const index = packIndexSchema.parse(JSON.parse(indexText));
  const packsDir = path.join(releaseDir, "packs");
  const guidesDir = path.join(releaseDir, "guides");
  if (!fs.existsSync(packsDir))
    return { index, packs: [], guidesDir, guideHashes: {} };
  const loaded = loadPackEntries(packsDir);
  const byName = new Map(index.packs.map((e) => [e.name, e]));
  const guideHashes: Record<string, string> = {};
  for (const { pack: p, files } of loaded) {
    const entry = byName.get(p.name);
    if (!entry) throw Error("Unexpected cached pack not in index: " + p.name);
    const expectedFiles = Object.keys(entry.files).sort();
    if (
      files.length !== expectedFiles.length ||
      files.some((f, i) => f !== expectedFiles[i])
    )
      throw Error("Cached pack file list mismatch: " + p.name);
    for (const [rel, expected] of Object.entries(entry.files)) {
      const content = readPlainUtf8(path.join(packsDir, rel));
      if (content === undefined || hash(content) !== expected)
        throw Error("Cached pack file digest mismatch: " + rel);
    }
    guideHashes[p.name] = hash(renderGuide(p));
  }
  return { index, packs: loaded.map((e) => e.pack), guidesDir, guideHashes };
}
