import path from "node:path";
import { cacheRoot, DEFAULT_REGISTRY, readPacksLock, readRevisionLock, loadRevisionPacks } from "../registry";
import { readRegularJson } from "./files";

export type PanelPackItem = {
  name: string;
  dependency: string;
  version: string;
  active: boolean;
  rules: number;
  blocking: number;
  advisory: number;
  hasUpdate: boolean;
  packUrl: string;
  docsUrl: string;
  upstreamUrl?: string;
};

export type PanelDepItem = {
  name: string;
  version: string;
  pack?: string;
  active: boolean;
};

function deriveStackLabels(
  lockedPackDeps: readonly string[],
): string[] {
  const seen = new Set<string>();
  const labels: string[] = [];
  const scopeCounts = new Map<string, number>();
  for (const dep of lockedPackDeps) {
    if (dep.startsWith("@") && dep.includes("/")) {
      const scope = dep.slice(0, dep.indexOf("/"));
      scopeCounts.set(scope, (scopeCounts.get(scope) ?? 0) + 1);
    }
  }
  for (const dep of [...lockedPackDeps].sort()) {
    let label = dep;
    if (dep.startsWith("@") && dep.includes("/")) {
      const scope = dep.slice(0, dep.indexOf("/"));
      if ((scopeCounts.get(scope) ?? 0) > 1) label = scope;
    }
    if (!seen.has(label)) {
      seen.add(label);
      labels.push(label);
    }
  }
  return labels;
}

function deriveUpstreamRepoUrl(rawPack: unknown): string | undefined {
  if (!rawPack || typeof rawPack !== "object") return undefined;
  const ev = (rawPack as { evidence?: unknown }).evidence;
  if (!Array.isArray(ev)) return undefined;
  for (const item of ev) {
    if (typeof item !== "string") continue;
    const m = /^https:\/\/github\.com\/([^/]+\/[^/]+)(?:\/|$)/.exec(item);
    if (m) return `https://github.com/${m[1]}`;
  }
  return undefined;
}

function countRawPackRules(rawPack: unknown): {
  rules: number;
  blocking: number;
  advisory: number;
} {
  const seen = new Map<string, boolean>();
  const walk = (node: unknown) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const el of node) walk(el);
      return;
    }
    const obj = node as Record<string, unknown>;
    if (
      typeof obj.id === "string" &&
      /^[A-Z][A-Z0-9-]*-\d+$/.test(obj.id) &&
      typeof obj.requirement === "string" &&
      typeof obj.source === "string"
    ) {
      if (!seen.has(obj.id)) seen.set(obj.id, Boolean(obj.advisory));
      return;
    }
    for (const v of Object.values(obj)) walk(v);
  };
  walk(rawPack);
  let blocking = 0;
  let advisory = 0;
  for (const isAdv of seen.values()) {
    if (isAdv) advisory++;
    else blocking++;
  }
  return { rules: seen.size, blocking, advisory };
}

function githubRepoFromRawUrl(rawUrl: string): string {
  const m =
    /^https:\/\/raw\.githubusercontent\.com\/([^/]+\/[^/]+)\//.exec(rawUrl);
  return m
    ? `https://github.com/${m[1]}`
    : "https://github.com/girayk/code-assist-packs";
}

function collectPackCatalog(
  resolvedRoot: string,
  lock: ReturnType<typeof readPacksLock> | ReturnType<typeof readRevisionLock>,
  updatedSet: Set<string>,
  newSet: Set<string>,
  publicKey?: string,
): { packs: PanelPackItem[]; projectDeps: PanelDepItem[] } {
  const release = lock?.release ?? DEFAULT_REGISTRY.release;
  const repoUrl = githubRepoFromRawUrl(lock?.lockVersion === 2 ? lock.channelUrl : lock?.url ?? DEFAULT_REGISTRY.url);
  const releaseDir = path.join(cacheRoot(), release);
  const packsDir = path.join(releaseDir, "packs");
  const byName = new Map<string, PanelPackItem>();

  const loadMeta = (relPath: string) => {
    try {
      const raw = readRegularJson(path.join(packsDir, relPath, "pack.json"));
      if (!raw)
        return { rules: 0, blocking: 0, advisory: 0, upstreamUrl: undefined };
      const counts = countRawPackRules(raw);
      return { ...counts, upstreamUrl: deriveUpstreamRepoUrl(raw) };
    } catch {
      return { rules: 0, blocking: 0, advisory: 0, upstreamUrl: undefined };
    }
  };

  if (lock?.lockVersion === 2) {
    let verified: ReturnType<typeof loadRevisionPacks> | undefined;
    try {
      verified = loadRevisionPacks(lock, undefined, publicKey);
    } catch {
      // A missing cache can still be repaired from the panel.
    }
    for (const [key, entry] of Object.entries(lock.packs)) {
      const pack = verified?.byRevision.get(key);
      byName.set(key, {
        name: key, dependency: entry.dependency, version: entry.version,
        active: !!pack, ...countRawPackRules(pack),
        hasUpdate: updatedSet.has(key) || updatedSet.has(entry.name),
        packUrl: `${repoUrl}/tree/${entry.commit}/${entry.path}`,
        docsUrl: `${repoUrl}/blob/${entry.commit}/${entry.path}/docs/README.md`,
        upstreamUrl: deriveUpstreamRepoUrl(pack),
      });
    }
  } else if (lock) {
    for (const [name, entry] of Object.entries(lock.packs)) {
      const meta = loadMeta(entry.path);
      byName.set(name, {
        name,
        dependency: entry.dependency,
        version: entry.version,
        active: true,
        rules: meta.rules,
        blocking: meta.blocking,
        advisory: meta.advisory,
        hasUpdate: updatedSet.has(name),
        packUrl: `${repoUrl}/tree/${release}/${entry.path}`,
        docsUrl: `${repoUrl}/blob/${release}/${entry.path}/docs/README.md`,
        ...(meta.upstreamUrl ? { upstreamUrl: meta.upstreamUrl } : {}),
      });
    }
  }

  if (lock?.lockVersion !== 2) try {
    const idxRaw = readRegularJson(path.join(releaseDir, "index.json"));
    const idxPacks = (idxRaw as { packs?: unknown } | undefined)?.packs;
    if (Array.isArray(idxPacks)) {
      for (const row of idxPacks) {
        if (!row || typeof row !== "object") continue;
        const e = row as {
          name?: unknown;
          dependency?: unknown;
          version?: unknown;
          path?: unknown;
        };
        if (
          typeof e.name !== "string" ||
          typeof e.dependency !== "string" ||
          typeof e.version !== "string" ||
          typeof e.path !== "string"
        )
          continue;
        if (byName.has(e.name)) continue;
        byName.set(e.name, {
          name: e.name,
          dependency: e.dependency,
          version: e.version,
          active: false,
          rules: 0,
          blocking: 0,
          advisory: 0,
          hasUpdate: newSet.has(e.name),
          packUrl: `${repoUrl}/tree/${release}/${e.path}`,
          docsUrl: `${repoUrl}/blob/${release}/${e.path}/docs/README.md`,
        });
      }
    }
  } catch {}

  const depToPack = new Map<string, string>();
  for (const p of byName.values()) {
    if (p.active) depToPack.set(p.dependency, p.name);
  }
  const depsMap = new Map<string, PanelDepItem>();
  const addPkgJson = (pkgPath: string) => {
    try {
      const raw = readRegularJson(pkgPath, 512 * 1024);
      if (!raw || typeof raw !== "object") return;
      const obj = raw as {
        dependencies?: Record<string, unknown>;
        devDependencies?: Record<string, unknown>;
      };
      for (const group of [obj.dependencies, obj.devDependencies]) {
        if (!group || typeof group !== "object") continue;
        for (const [dep, ver] of Object.entries(group)) {
          if (typeof ver !== "string") continue;
          const pack = depToPack.get(dep);
          const existing = depsMap.get(dep);
          if (!existing || (pack && !existing.active)) {
            depsMap.set(dep, {
              name: dep,
              version: ver.replace(/^[^0-9]*/, "") || ver,
              ...(pack ? { pack } : {}),
              active: Boolean(pack),
            });
          }
        }
      }
    } catch {}
  };
  addPkgJson(path.join(resolvedRoot, "package.json"));
  if (lock?.lockVersion === 2) {
    let verified: ReturnType<typeof loadRevisionPacks> | undefined;
    try {
      verified = loadRevisionPacks(lock, undefined, publicKey);
    } catch {
      // A missing cache can still be repaired from the panel.
    }
    for (const [key, entry] of Object.entries(lock.packs)) {
      const pack = verified?.byRevision.get(key);
      byName.set(key, {
        name: key, dependency: entry.dependency, version: entry.version,
        active: !!pack, ...countRawPackRules(pack),
        hasUpdate: updatedSet.has(key) || updatedSet.has(entry.name),
        packUrl: `${repoUrl}/tree/${entry.commit}/${entry.path}`,
        docsUrl: `${repoUrl}/blob/${entry.commit}/${entry.path}/docs/README.md`,
        upstreamUrl: deriveUpstreamRepoUrl(pack),
      });
    }
  } else if (lock) {
    for (const consumer of Object.keys(lock.consumers)) {
      if (!consumer) continue;
      addPkgJson(path.join(resolvedRoot, consumer, "package.json"));
    }
  }

  const packs = [...byName.values()].sort(
    (a, b) =>
      Number(b.active) - Number(a.active) ||
      Number(b.hasUpdate) - Number(a.hasUpdate) ||
      (a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
  );
  const projectDeps = [...depsMap.values()].sort(
    (a, b) =>
      Number(b.active) - Number(a.active) ||
      (a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
  );
  return { packs, projectDeps };
}

export { deriveStackLabels, collectPackCatalog };
