import fs from "node:fs";
import path from "node:path";
import ignore from "ignore";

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

export { readPlainUtf8, writeAtomic };
