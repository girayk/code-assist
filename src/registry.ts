import fs from "node:fs";
import path from "node:path";
import type { ConsumerReleaseInfo } from "./engine";
import { writeAtomic, discoverDependencies } from "./registry/files";
import {
  SUPPORTED_PACK_FORMAT,
  SAFE_RELEASE,
  type PackIndexEntry,
  assertSafeRelease,
  selectIndexEntries,
  selectBestIndexEntries,
} from "./registry/pack-index";
import {
  type PacksLock,
  PACKS_LOCK_FILE,
  readPacksLock,
  writePacksLock,
} from "./registry/lock";
import {
  RegistryHttpError,
  cacheRoot,
  assertSafeBaseUrl,
  type CacheTarget,
  loadOrFetchIndex,
  ensurePacksInCache,
} from "./registry/cache";
import {
  type PackUpdateStatus,
  writePackUpdateStatus,
  diffProjectPacks,
} from "./registry/update";
export { readManifestFiles, discoverDependencies } from "./registry/files";
export {
  signIndexText,
  verifyIndexSignature,
  selectIndexEntries,
  selectBestIndexEntries,
} from "./registry/pack-index";
export type { PackIndexEntry, PackIndex } from "./registry/pack-index";
export {
  PACKS_LOCK_FILE,
  readPacksLock,
  writePacksLock,
} from "./registry/lock";
export type { PacksLock } from "./registry/lock";
export { cacheRoot, loadLockedPacks, loadCachedPacks } from "./registry/cache";
export {
  packUpdateStatusPath,
  readPackUpdateStatus,
  writePackUpdateStatus,
  isPackUpdateDue,
  diffProjectPacks,
} from "./registry/update";
export type { PackUpdateStatus } from "./registry/update";

import { initRevisionProject } from "./registry/revision-project";
import { readRevisionLock } from "./registry/revision-lock";
import { CATALOG_CHANNEL, CATALOG_KEY } from "./registry/catalog-channel";
export { CATALOG_CHANNEL, readCatalogChannel } from "./registry/catalog-channel";
export {
  readRevisionLock,
  writeRevisionLock,
  REVISION_LOCK_FILE,
  type RevisionLock,
} from "./registry/revision-lock";
export { loadRevisionPacks, syncRevisionLock } from "./registry/revision-cache";
export {
  initRevisionProject,
  checkRevisionUpdates,
} from "./registry/revision-project";

export const DEFAULT_REGISTRY = {
  url: "https://raw.githubusercontent.com/girayk/code-assist-packs/v2026.12.28",
  release: "v2026.12.28",
  indexSha256:
    "fdc82cac8c43c8f633b1f307f750bb7a4b3404f9ba3195bd2289540d1ce6ecea",
  publicKey: CATALOG_KEY,
} as const;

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

export type SyncResult = {
  release: string;
  cacheDir: string;
  downloaded: string[];
  cached: string[];
  missing: string[];
  incompatible: string[];
};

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

// Only fresh, implicit default init may use the pinned legacy catalog
// before the publisher bootstraps the channel.
export async function initDefaultProject(
  options: Parameters<typeof initRevisionProject>[0],
) {
  if (options.channelUrl || readRevisionLock(options.root))
    return initRevisionProject(options);
  if (!options.offline) {
    try {
      return await initRevisionProject(options);
    } catch (error) {
      if (
        !(error instanceof RegistryHttpError) ||
        error.url !== CATALOG_CHANNEL ||
        error.status !== 404
      )
        throw error;
    }
  }
  if (readRevisionLock(options.root) || readPacksLock(options.root))
    throw Error("Pack lock changed during init. Retry initialization.");
  const fallback = options.offline
    ? "Offline initialization used the cached legacy catalog."
    : "The revision channel is unavailable. Used the pinned legacy catalog.";
  const result = await initProject({
    ...options,
    baseUrl: DEFAULT_REGISTRY.url,
    release: DEFAULT_REGISTRY.release,
    indexSha256: DEFAULT_REGISTRY.indexSha256,
    publicKey: DEFAULT_REGISTRY.publicKey,
    consumers: [...options.consumers],
  });
  return { ...result, fallback };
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

function datedTag(tag: string): boolean {
  const match = /^v(\d{4})\.(\d{2})\.(\d{2})(?:\.\d+)?$/.exec(tag);
  if (!match) return false;
  const date = match.slice(1).join("-");
  const time = Date.parse(date);
  return Number.isFinite(time) && new Date(time).toISOString().startsWith(date);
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
          datedTag(m[1]) &&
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
