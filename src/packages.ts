import path from "node:path";
import type { Files } from "./language";

// The packages of a workspace. A file belongs to the nearest one.
export const parent = (s: string) =>
  s === "." ? "" : path.posix.dirname(s) === "." ? "" : path.posix.dirname(s);
export type LockEntry = {
  name?: string;
  version?: string;
  link?: boolean;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
};
// The input of one package that no check can work with, or too much of it.
export class StopError extends Error {}
const broken = new WeakSet<object>();
export const readable = (manifest: object) => !broken.has(manifest);
// A manifest that cannot be read stands for a package without a check, so it
// does not stop the other packages.
function manifest(text: string): LockEntry & Record<string, unknown> {
  try {
    const value = JSON.parse(text);
    if (value && typeof value === "object" && !Array.isArray(value))
      return value;
  } catch {}
  const empty = {};
  broken.add(empty);
  return empty;
}
export function consumers(files: Files, names: string[]) {
  const manifests = new Map<string, LockEntry & Record<string, unknown>>();
  for (const file of names) {
    if (file.endsWith("/") || path.posix.basename(file) !== "package.json")
      continue;
    const root = parent(file);
    const pkg = manifest(files[file]);
    // Node also uses nested manifests to set a module format within a package.
    if (
      !root ||
      !readable(pkg) ||
      Object.hasOwn(files, path.posix.join(root, "pnpm-lock.yaml")) ||
      Object.hasOwn(files, path.posix.join(root, "package-lock.json")) ||
      Object.hasOwn(files, path.posix.join(root, "yarn.lock")) ||
      Object.hasOwn(files, path.posix.join(root, "bun.lock")) ||
      [
        "name",
        "version",
        "scripts",
        "workspaces",
        "dependencies",
        "devDependencies",
        "peerDependencies",
        "optionalDependencies",
      ].some((key) => Object.hasOwn(pkg, key))
    )
      manifests.set(root, pkg);
  }
  return manifests;
}
type Tree = { roots: readonly string[]; rootOnly?: boolean };
// Whether a package is inside a route folder of a framework. The framework reads
// the folder whatever a manifest inside it says. A tree with `rootOnly` has no
// folders.
export const routeRoot = (outer: string, inner: string, tree: Tree) =>
  !tree.rootOnly &&
  tree.roots.some((r) =>
    (inner + "/").startsWith(path.posix.join(outer, r) + "/"),
  );
// A manifest inside a route folder that declares no dependency makes no package:
// its code gets every release from the package above it. With a dependency, a
// workspace or a lock file of its own it can get other releases.
export function withoutInner(
  files: Files,
  manifests: ReturnType<typeof consumers>,
  trees: readonly (Tree & { dependency: string; selected?: (consumer: string) => boolean })[],
) {
  const groups = (pkg: LockEntry) =>
    [
      pkg.dependencies,
      pkg.peerDependencies,
      pkg.devDependencies,
      pkg.optionalDependencies,
    ].filter((x) => x !== undefined && x !== null);
  const outerFirst = [...manifests].sort(([a], [b]) => a.length - b.length);
  for (const [root, pkg] of outerFirst) {
    if (
      !root ||
      !readable(pkg) ||
      Object.hasOwn(pkg, "workspaces") ||
      groups(pkg).some((x) => Object.keys(x).length) ||
      ["pnpm-lock.yaml", "package-lock.json", "yarn.lock", "bun.lock"].some(
        (f) => Object.hasOwn(files, path.posix.join(root, f)),
      )
    )
      continue;
    for (let dir = root; dir;) {
      dir = parent(dir);
      const outer = manifests.get(dir);
      if (!outer) continue;
      const inside = trees.some(
        (t) =>
          (!t.selected || t.selected(dir)) &&
          groups(outer).some((x) => Object.hasOwn(x, t.dependency)) &&
          routeRoot(dir, root, t),
      );
      if (inside) manifests.delete(root);
      break;
    }
  }
  return manifests;
}
// The package of a file is the nearest root above it. Walking up from the file
// keeps this fast for a repository with many packages.
const rootSets = new WeakMap<readonly string[], Set<string>>();
export function owner(
  roots: readonly string[],
  file: string,
): string | undefined {
  let set = rootSets.get(roots);
  if (!set) rootSets.set(roots, (set = new Set(roots)));
  for (let end = file.lastIndexOf("/"); end > 0;) {
    const dir = file.slice(0, end);
    if (set.has(dir)) return dir;
    end = file.lastIndexOf("/", end - 1);
  }
  return set.has("") ? "" : undefined;
}
// The files of each package, in the given order.
export function byOwner(roots: readonly string[], names: readonly string[]) {
  const groups = new Map<string, string[]>(roots.map((r) => [r, []]));
  for (const name of names) {
    const root = owner(roots, name);
    if (root !== undefined) groups.get(root)!.push(name);
  }
  return groups;
}
// The directory entry of a package whose source is left out says why. The entry
// is part of the view, so every copy of the view keeps it.
const entry = (consumer: string) => consumer + "/";
export const unchecked = (files: Files, consumer: string): string | undefined =>
  files[entry(consumer)] || undefined;
export function leaveOut(files: Files, consumer: string, reason: string) {
  files[entry(consumer)] = reason;
}
