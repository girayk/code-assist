import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { renderGuide, renderTopicGuides } from "../guide";
import { hash } from "../model";
import { loadPackEntries, loadPackEntry, Pack } from "../pack";
import { readPlainUtf8, writeAtomic } from "./files";
import {
  SHA256,
  packIndexSchema,
  type PackIndex,
  verifyIndexSignature,
  assertSafeRelease,
} from "./pack-index";
import type { PacksLock } from "./lock";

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

export class RegistryHttpError extends Error {
  constructor(readonly url: string, readonly status: number) {
    super(`Failed to fetch ${url} (HTTP ${status})`);
  }
}

export async function fetchText(url: string, deadline: number): Promise<string> {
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
    throw new RegistryHttpError(url, response.status);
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
    const loaded = loadVerifiedPack(packsDir, { name, ...entry });
    packs.push(loaded.pack);
    guideHashes[name] = hash(renderGuide(loaded.pack));
  }
  return { lock, packs, guidesDir, guideHashes };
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

export {
  assertSafeBaseUrl,
  type CacheTarget,
  loadOrFetchIndex,
  ensurePacksInCache,
};

export function loadVerifiedPack(packsDir: string, entry: CacheTarget) {
  const name = entry.name;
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
  return loaded;
}
