import fs from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { renderGuide } from "../guide";
import { hash } from "../model";
import type { Pack } from "../pack";
import type { SyncResult } from "../registry";
import {
  cacheRoot,
  ensurePacksInCache,
  fetchText,
  loadVerifiedPack,
} from "./cache";
import {
  catalogOrigins,
  catalogKey,
  CATALOG_KEY,
  verifyCatalog,
} from "./catalog-channel";
import { readPlainUtf8, writeAtomic } from "./files";
import { SUPPORTED_PACK_FORMAT } from "./pack-index";
import {
  compatible,
  revisionKey,
  type RevisionEntry,
  type RevisionIndex,
} from "./revision-index";
import {
  engineVersion,
  parseRevisionLock,
  resolveRevisions,
  type RevisionLock,
} from "./revision-lock";

const root = (cacheDir?: string) => path.join(cacheRoot(cacheDir), "revisions");
export const indexPath = (digest: string, cacheDir?: string) =>
  path.join(root(cacheDir), digest + ".json");
const directory = (e: RevisionEntry, cacheDir?: string) =>
  path.join(
    root(cacheDir),
    hash(
      JSON.stringify([
        revisionKey(e),
        e.commit,
        Object.entries(e.files).sort(),
      ]),
    ),
  );

function verifySelection(lock: RevisionLock, index: RevisionIndex) {
  const entries = new Map(index.packs.map((e) => [revisionKey(e), e]));
  for (const [key, e] of Object.entries(lock.packs)) {
    if (!isDeepStrictEqual(entries.get(key), e))
      throw Error("Locked revision differs from signed catalog: " + key);
    if (!compatible(e, engineVersion, SUPPORTED_PACK_FORMAT))
      throw Error("Incompatible locked revision: " + key);
  }
  // Replay selection with the original capabilities. An engine upgrade must
  // never reinterpret an existing lock as opting into newer revisions.
  const consumers = Object.entries(lock.consumers).map(([consumer, info]) => ({
    consumer,
    packageManager: info.packageManager,
    dependencies: Object.fromEntries(
      Object.entries(info.dependencies).map(([dep, row]) => [
        dep,
        row.version ?? undefined,
      ]),
    ),
  }));
  const expected = resolveRevisions(
    index,
    lock,
    lock.channelUrl,
    lock.signature,
    consumers,
    lock.resolver,
  );
  if (!isDeepStrictEqual(lock, expected))
    throw Error("Invalid revision binding or evidence in lock");
}
function load(dir: string, e: RevisionEntry) {
  const { pack } = loadVerifiedPack(path.join(dir, "packs"), e);
  const releases = Object.fromEntries(
    (pack.verifiedReleases ?? []).map((r) => [r.version, r.requires]),
  );
  if (
    pack.format !== e.packFormat ||
    pack.version !== e.version ||
    pack.dependency !== e.dependency ||
    !isDeepStrictEqual(pack.requires, e.requires) ||
    !isDeepStrictEqual(
      [...(pack.files?.pathExtensions ?? [])].sort(),
      e.pathExtensions,
    ) ||
    !isDeepStrictEqual(
      pack.manifest?.document ? [pack.manifest.document.file] : [],
      e.documents,
    ) ||
    !isDeepStrictEqual(releases, e.releaseRequires)
  )
    throw Error(
      "Pack evidence differs from signed metadata: " + revisionKey(e),
    );
  return pack;
}
export function loadRevisionPacks(
  input: RevisionLock,
  cacheDir?: string,
  publicKey: string = CATALOG_KEY,
) {
  const lock = parseRevisionLock(input);
  const text = readPlainUtf8(indexPath(lock.indexSha256, cacheDir));
  if (text === undefined)
    throw Error("Locked catalog not cached. Run sync first.");
  verifySelection(
    lock,
    verifyCatalog(
      lock,
      text,
      lock.signature,
      catalogKey(lock.channelUrl, publicKey),
    ),
  );
  const byRevision = new Map<string, Pack>(),
    guideDirs = new Map<string, string>();
  const guideHashes: Record<string, string> = {};
  for (const [key, e] of Object.entries(lock.packs)) {
    const dir = directory(e, cacheDir);
    const pack = load(dir, e);
    byRevision.set(key, pack);
    guideDirs.set(key, path.join(dir, "guides"));
    guideHashes[key] = hash(renderGuide(pack));
  }
  return {
    lock,
    packs: [...byRevision.values()],
    byRevision,
    guideDirs,
    guideHashes,
  };
}

export async function syncRevisionLock(options: {
  lock: RevisionLock;
  cacheDir?: string;
  publicKey?: string;
  timeoutMs?: number;
  offline?: boolean;
}): Promise<SyncResult> {
  const lock = parseRevisionLock(options.lock);
  const { cacheDir, offline = false, publicKey = CATALOG_KEY } = options;
  const deadline = Date.now() + (options.timeoutMs ?? 10000);
  const origins = catalogOrigins(lock.channelUrl);
  const file = indexPath(lock.indexSha256, cacheDir);
  const existing = readPlainUtf8(file);
  if (existing === undefined && offline)
    throw Error("Locked catalog not cached and offline mode is enabled");
  const text =
    existing ??
    (await fetchText(
      origins.assets + "/" + lock.release + "/index.json",
      deadline,
    ));
  verifySelection(
    lock,
    verifyCatalog(
      lock,
      text,
      lock.signature,
      catalogKey(lock.channelUrl, publicKey),
    ),
  );
  if (existing === undefined) writeAtomic(file, text);
  const downloaded: string[] = [],
    cached: string[] = [],
    missing: string[] = [];
  for (const [key, e] of Object.entries(lock.packs)) {
    const dir = directory(e, cacheDir);
    const source = origins.source + "/" + e.commit;
    if (fs.existsSync(dir)) {
      load(dir, e);
      await ensurePacksInCache(source, dir, [e], true, deadline);
      cached.push(key);
    } else if (offline) {
      missing.push(key);
    } else {
      // Never expose a partially downloaded or unparseable revision to readers.
      const stage = fs.mkdtempSync(dir + ".stage-");
      try {
        await ensurePacksInCache(source, stage, [e], false, deadline);
        load(stage, e);
        try {
          fs.renameSync(stage, dir);
        } catch (error) {
          if (!fs.existsSync(dir)) throw error;
          load(dir, e); // A concurrent sync won the rename.
        }
        downloaded.push(key);
      } finally {
        fs.rmSync(stage, { recursive: true, force: true });
      }
    }
  }
  return {
    release: lock.release,
    cacheDir: root(cacheDir),
    downloaded,
    cached,
    missing,
    incompatible: lock.incompatible,
  };
}
