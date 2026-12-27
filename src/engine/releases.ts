import { pnpmLock, pnpmRelease } from "../pnpm";
import {
  bunLock,
  accepts,
  bunRelease,
  LockError,
  yarnLock,
  yarnRelease,
} from "../locks";
import path from "node:path";
import { compare as compareSemver, major, minor, valid } from "semver";
import { Files } from "../language";
import { Pack } from "../pack";
import { consumers, LockEntry, parent } from "../packages";

function declarations(pkg: LockEntry) {
  return {
    ...pkg.dependencies,
    ...pkg.peerDependencies,
    ...pkg.devDependencies,
    ...pkg.optionalDependencies,
  };
}
const lockFiles = [
  "package-lock.json",
  "pnpm-lock.yaml",
  "yarn.lock",
  "bun.lock",
];
class LockCache extends Map<string, Record<string, LockEntry>> {
  readonly pnpm = new Map<string, ReturnType<typeof pnpmLock>>();
  readonly yarn = new Map<string, ReturnType<typeof yarnLock>>();
  readonly bun = new Map<string, ReturnType<typeof bunLock>>();
  readonly unreadable = new Set<string>();
  // The unreadable lock file of each package that asked for a release.
  readonly broken = new Map<string, string>();
}
function npmLock(text: string) {
  try {
    return JSON.parse(text)?.packages;
  } catch {
    throw new LockError("package-lock.json");
  }
}
// A lock file with merge conflict markers names no release. Its packages are
// reported as not checked, and the other packages are still checked.
function lockFile<T>(
  known: Map<string, T | undefined>,
  file: string,
  read: () => T | undefined,
  root: string,
  cache: LockCache,
): T | undefined {
  if (!known.has(file))
    try {
      known.set(file, read());
    } catch (e) {
      if (!(e instanceof LockError)) throw e;
      cache.unreadable.add(file);
      known.set(file, undefined);
    }
  if (cache.unreadable.has(file)) cache.broken.set(root, file);
  return known.get(file);
}
function version(
  files: Files,
  root: string,
  dependency: string,
  cache: LockCache,
  manifests: ReturnType<typeof consumers>,
  requested?: string,
  required: string[] = [],
) {
  const manifestInput = manifests.get(root)!;
  let manager: string | undefined;
  for (let dir = root; ; dir = parent(dir)) {
    const file = path.posix.join(dir, "package-lock.json");
    const yaml = path.posix.join(dir, "pnpm-lock.yaml");
    const yarn = path.posix.join(dir, "yarn.lock");
    const bun = path.posix.join(dir, "bun.lock");
    // A workspace lock must agree with the consumer and its owning project.
    // Stop at the nearest lock so a separate nested project stays independent.
    const declared = manifests.get(dir)?.packageManager;
    if (declared !== undefined) {
      if (typeof declared !== "string") return;
      const name = /^(npm|pnpm|yarn|bun)@.+/.exec(declared)?.[1];
      if (!name || (manager && manager !== name)) return;
      manager = name;
    }
    const present = [
      Object.hasOwn(files, file) ? "npm" : undefined,
      Object.hasOwn(files, yaml) ? "pnpm" : undefined,
      Object.hasOwn(files, yarn) ? "yarn" : undefined,
      Object.hasOwn(files, bun) ? "bun" : undefined,
    ].filter((x): x is string => x !== undefined);
    // The project says itself which of several lock files counts.
    if (present.length > 1) {
      if (!manager || !present.includes(manager)) return undefined;
      present.splice(0, present.length, manager);
    }
    const workspace = path.posix.relative("/" + dir, "/" + root);
    if (present[0] === "pnpm") {
      if (manager && manager !== "pnpm") return;
      return pnpmRelease(
        lockFile(cache.pnpm, yaml, () => pnpmLock(files[yaml]), root, cache),
        workspace,
        dependency,
        requested,
        manifestInput,
        required,
      );
    }
    if (present[0] === "yarn") {
      if (manager && manager !== "yarn") return;
      return yarnRelease(
        lockFile(cache.yarn, yarn, () => yarnLock(files[yarn]), root, cache),
        workspace,
        dependency,
        requested,
        manifests.get(dir),
      );
    }
    if (present[0] === "bun") {
      if (manager && manager !== "bun") return;
      return bunRelease(
        lockFile(cache.bun, bun, () => bunLock(files[bun]), root, cache),
        workspace,
        dependency,
        requested,
      );
    }
    if (present[0] === "npm") {
      if (manager && manager !== "npm") return;
      const packages = lockFile(
        cache,
        file,
        () => npmLock(files[file]),
        root,
        cache,
      );
      const manifest = packages?.[workspace];
      // An ancestor lock can only establish a release for a recorded workspace.
      if (workspace && !manifest) return;
      if (
        manifest &&
        requested !== undefined &&
        declarations(manifest)[dependency] !== requested
      )
        return;
      for (let sub = workspace; ; sub = parent(sub)) {
        const entry =
          packages?.[path.posix.join(sub, "node_modules", dependency)];
        if (entry) {
          if (
            entry.link ||
            (entry.name !== undefined && entry.name !== dependency) ||
            !entry.version ||
            !valid(entry.version) ||
            (requested !== undefined && !accepts(entry.version, requested))
          )
            return;
          return entry.version;
        }
        if (!sub) break;
      }
      return undefined;
    }
    if (!dir) return undefined;
  }
}

function selectPack(
  dep: string,
  resolved: { pack: Pack; target: Record<string, string> }[],
) {
  if (resolved.length <= 1) return resolved[0];
  const rank = ({
    pack: p,
    target,
  }: {
    pack: Pack;
    target: Record<string, string>;
  }) => {
    const tv = target[dep];
    if (
      p.version === tv &&
      Object.entries(p.requires).every(([d, v]) => target[d] === v)
    )
      return 0;
    if (
      p.verifiedReleases?.some(
        (r) =>
          r.version === tv &&
          Object.entries(r.requires).every(([d, v]) => target[d] === v),
      )
    )
      return 1;
    if (valid(p.version) && valid(tv) && major(p.version) === major(tv))
      return 2;
    return 3;
  };
  return [...resolved].sort((a, b) => {
    const ra = rank(a),
      rb = rank(b);
    if (ra !== rb) return ra - rb;
    const av = valid(a.pack.version),
      bv = valid(b.pack.version),
      tv = valid(a.target[dep]);
    if (ra === 3 && av && bv && tv) {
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
    return a.pack.name < b.pack.name ? -1 : a.pack.name > b.pack.name ? 1 : 0;
  })[0];
}

export type ConsumerReleaseInfo = {
  consumer: string;
  packageManager: "npm" | "pnpm" | "yarn" | "bun" | "none" | "ambiguous";
  dependencies: Record<string, string | undefined>;
};

export function inspectReleases(files: Files): ConsumerReleaseInfo[] {
  const names = Object.keys(files).sort();
  const manifests = consumers(files, names);
  const roots = [...manifests.keys()].sort();
  const lockCache = new LockCache();
  return roots.map((consumer) => {
    let packageManager: ConsumerReleaseInfo["packageManager"] = "none";
    let manager: string | undefined;
    for (let dir = consumer; ; dir = parent(dir)) {
      const present = (
        [
          Object.hasOwn(files, path.posix.join(dir, "package-lock.json"))
            ? "npm"
            : undefined,
          Object.hasOwn(files, path.posix.join(dir, "pnpm-lock.yaml"))
            ? "pnpm"
            : undefined,
          Object.hasOwn(files, path.posix.join(dir, "yarn.lock"))
            ? "yarn"
            : undefined,
          Object.hasOwn(files, path.posix.join(dir, "bun.lock"))
            ? "bun"
            : undefined,
        ] as const
      ).filter(
        (x): x is "npm" | "pnpm" | "yarn" | "bun" => x !== undefined,
      );
      const declared = /^\w+/.exec(String(manifests.get(dir)?.packageManager));
      manager = declared?.[0] ?? manager;
      if (present.length > 1) {
        packageManager = present.find((x) => x === manager) ?? "ambiguous";
        break;
      }
      if (present.length === 1) {
        packageManager = present[0];
        break;
      }
      if (!dir) break;
    }
    const pkg = manifests.get(consumer)!;
    const deps = declarations(pkg);
    const resolved: Record<string, string | undefined> = {};
    for (const dep of Object.keys(deps).sort()) {
      resolved[dep] = version(
        files,
        consumer,
        dep,
        lockCache,
        manifests,
        deps[dep],
      );
    }
    return { consumer, packageManager, dependencies: resolved };
  });
}

// Below 1.0.0 the minor number carries the breaking changes. A version that is
// not a release number (a tag, a commit) cannot be compared and counts as equal.
const sameMajor = (a: string, b: string) =>
  !valid(a) ||
  !valid(b) ||
  (major(a) === major(b) && (major(a) > 0 || minor(a) === minor(b)));
const installed = (
  requires: Record<string, string>,
  target: Record<string, string>,
) => Object.entries(requires).every(([d, v]) => target[d] === v);

export {
  declarations,
  lockFiles,
  LockCache,
  version,
  selectPack,
  sameMajor,
  installed,
};
