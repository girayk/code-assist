import fs from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { ConsumerReleaseInfo } from "../engine";
import { fetchText } from "./cache";
import {
  CATALOG_CHANNEL,
  CATALOG_KEY,
  catalogOrigins,
  catalogKey,
  readCatalogChannel,
  verifyCatalog,
} from "./catalog-channel";
import { writeAtomic, readPlainUtf8 } from "./files";
import { indexPath, syncRevisionLock } from "./revision-cache";
import { revisionKey } from "./revision-index";
import {
  readRevisionLock,
  resolveRevisions,
  REVISION_LOCK_FILE,
  writeRevisionLock,
  type RevisionLock,
} from "./revision-lock";
import { writePackUpdateStatus, type PackUpdateStatus } from "./update";

type Options = {
  root: string;
  consumers: readonly ConsumerReleaseInfo[];
  channelUrl?: string;
  publicKey?: string;
  cacheDir?: string;
  timeoutMs?: number;
  offline?: boolean;
  autoSync?: boolean;
};
function compareTags(a: string, b: string) {
  const left = a.slice(8).split(".").map(Number),
    right = b.slice(8).split(".").map(Number);
  for (let i = 0; i < left.length; i++)
    if (left[i] !== right[i]) return left[i] - right[i];
  return 0;
}
function changes(previous: RevisionLock | undefined, next: RevisionLock) {
  const updated = new Set<string>(),
    added = new Set<string>(),
    details: string[] = [];
  for (const [consumer, info] of Object.entries(next.consumers)) {
    for (const [dep, { pack: key }] of Object.entries(info.dependencies)) {
      const before = previous?.consumers[consumer]?.dependencies[dep]?.pack;
      if (key && key !== before) {
        (before ? updated : added).add(next.packs[key].name);
        details.push(
          (consumer || ".") +
            ": " +
            (before ?? "unlocked") +
            " -> " +
            key +
            (next.unresolved.includes(consumer + ":" + dep)
              ? " (closest compatible, unverified)"
              : " (reviewed release)"),
        );
      }
    }
  }
  return {
    updatedPacks: [...updated].sort(),
    newPacks: [...added].sort(),
    changes: details,
  };
}
async function discover(options: Options, previous: RevisionLock | undefined) {
  if (options.offline)
    throw Error(
      "Cannot discover a revision catalog offline. Use sync --offline with an existing lock.",
    );
  const deadline = Date.now() + (options.timeoutMs ?? 15000);
  const channelUrl =
    options.channelUrl ?? previous?.channelUrl ?? CATALOG_CHANNEL;
  const publicKey = catalogKey(channelUrl, options.publicKey);
  if (channelUrl !== CATALOG_CHANNEL) {
    const config = readPlainUtf8(
      path.join(options.root, ".code-assist/config.json"),
    );
    if (
      config !== undefined &&
      JSON.parse(config)?.registry?.publicKey !== publicKey
    )
      throw Error(
        "Custom channel must match the configured registry public key",
      );
  }
  const ref = await readCatalogChannel(channelUrl, publicKey, deadline);
  if (previous) {
    const order = compareTags(ref.release, previous.release);
    if (order < 0) throw Error("Refusing older catalog " + ref.release);
    if (order === 0 && ref.indexSha256 !== previous.indexSha256)
      throw Error("Catalog digest changed under an immutable tag");
  }
  const url =
    catalogOrigins(channelUrl).assets + "/" + ref.release + "/index.json";
  const file = indexPath(ref.indexSha256, options.cacheDir);
  const cached = readPlainUtf8(file);
  const text = cached ?? (await fetchText(url, deadline));
  const signature =
    previous?.indexSha256 === ref.indexSha256
      ? previous.signature
      : (await fetchText(url + ".sig", deadline)).trim();
  const index = verifyCatalog(ref, text, signature, publicKey);
  if (previous) {
    const entries = new Map(index.packs.map((e) => [revisionKey(e), e]));
    for (const [key, e] of Object.entries(previous.packs))
      if (!isDeepStrictEqual(entries.get(key), e))
        throw Error(
          "Previously locked revision changed or disappeared: " + key,
        );
  }
  if (cached === undefined) writeAtomic(file, text);
  const lock = resolveRevisions(
    index,
    ref,
    channelUrl,
    signature,
    options.consumers,
  );
  return { lock, deadline, ...changes(previous, lock) };
}

export async function checkRevisionUpdates(
  options: Options,
): Promise<PackUpdateStatus> {
  const previous = readRevisionLock(options.root);
  if (!previous) throw Error("Missing revision lock");
  const { lock, updatedPacks, newPacks } = await discover(options, previous);
  const status = {
    checkedAt: new Date().toISOString(),
    lockedRelease: previous.release,
    latestRelease: lock.release,
    latestUrl: lock.channelUrl,
    updatedPacks,
    newPacks,
    hasUpdate: updatedPacks.length + newPacks.length > 0,
  };
  writePackUpdateStatus(options.root, status);
  return status;
}

export async function initRevisionProject(options: Options) {
  const previous = readRevisionLock(options.root);
  const { lock, changes, deadline } = await discover(options, previous);
  const result = await syncRevisionLock({
    ...options,
    lock,
    timeoutMs: deadline - Date.now(),
  });
  if (!isDeepStrictEqual(readRevisionLock(options.root), previous))
    throw Error("Revision lock changed during update; retry");
  const configPath = path.join(options.root, ".code-assist/config.json");
  const configCreated = !fs.existsSync(configPath);
  if (configCreated) {
    const custom =
      lock.channelUrl !== CATALOG_CHANNEL
        ? {
            url: lock.channelUrl.replace(/\/channel\.json$/, ""),
            release: "catalog-v2",
            publicKey: options.publicKey ?? CATALOG_KEY,
          }
        : {};
    writeAtomic(
      configPath,
      JSON.stringify(
        {
          enabled: true,
          documentation: true,
          registry: { ...custom, autoSync: !!options.autoSync },
        },
        null,
        2,
      ) + "\n",
    );
  }
  writeRevisionLock(options.root, lock);
  return {
    ...result,
    configCreated,
    lockFile: REVISION_LOCK_FILE,
    packs: Object.keys(lock.packs),
    unsupported: lock.unsupported,
    unresolved: lock.unresolved,
    consumers: lock.consumers,
    changes,
  };
}
