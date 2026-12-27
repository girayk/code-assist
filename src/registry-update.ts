import path from "node:path";
import type { ConsumerReleaseInfo } from "./engine";
import { readPlainUtf8, writeAtomic } from "./registry-files";
import {
  SUPPORTED_PACK_FORMAT,
  type PackIndexEntry,
  type PackIndex,
  selectBestIndexEntries,
} from "./registry-index";
import type { PacksLock } from "./registry-lock";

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
