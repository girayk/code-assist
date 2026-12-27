import fs from "node:fs";
import path from "node:path";

const MAX_DTS_BYTES = 2 * 1024 * 1024;

export type DtsSource = {
  rootDir?: string;
  virtualFiles?: Record<string, string>;
};

function splitPackageSpecifier(spec: string): { pkgRoot: string; subpath: string } {
  if (spec.startsWith("@")) {
    const parts = spec.split("/");
    if (parts.length >= 2) {
      return {
        pkgRoot: parts[0] + "/" + parts[1],
        subpath: parts.length > 2 ? "./" + parts.slice(2).join("/") : ".",
      };
    }
  }
  const slash = spec.indexOf("/");
  if (slash === -1) return { pkgRoot: spec, subpath: "." };
  return { pkgRoot: spec.slice(0, slash), subpath: "./" + spec.slice(slash + 1) };
}

function typesPackageName(pkgRoot: string): string {
  if (pkgRoot.startsWith("@")) {
    return "@types/" + pkgRoot.slice(1).replace("/", "__");
  }
  return "@types/" + pkgRoot;
}

function readDiskRegular(absPath: string): string | undefined {
  const st = fs.lstatSync(absPath, { throwIfNoEntry: false });
  if (!st || !st.isFile() || st.size > MAX_DTS_BYTES) return undefined;
  let fd: number;
  try {
    fd = fs.openSync(absPath, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  } catch {
    return undefined;
  }
  try {
    const fst = fs.fstatSync(fd);
    if (!fst.isFile() || fst.size > MAX_DTS_BYTES) return undefined;
    return fs.readFileSync(fd, "utf8");
  } finally {
    fs.closeSync(fd);
  }
}

function pickExportTypes(node: unknown): string | undefined {
  if (typeof node === "string") return node.endsWith(".d.ts") || node.endsWith(".d.mts") || node.endsWith(".d.cts") ? node : undefined;
  if (!node || typeof node !== "object" || Array.isArray(node)) return undefined;
  const rec = node as Record<string, unknown>;
  if (typeof rec.types === "string") return rec.types;
  for (const key of ["import", "require", "default"]) {
    if (rec[key]) {
      const sub = pickExportTypes(rec[key]);
      if (sub) return sub;
    }
  }
  return undefined;
}

function extractPkgTypesRel(pkgJsonText: string, subpath: string): string | undefined {
  let pkg: Record<string, unknown>;
  try {
    pkg = JSON.parse(pkgJsonText) as Record<string, unknown>;
  } catch {
    return undefined;
  }
  if (!pkg || typeof pkg !== "object") return undefined;
  if (pkg.exports && typeof pkg.exports === "object" && !Array.isArray(pkg.exports)) {
    const exportsMap = pkg.exports as Record<string, unknown>;
    if (exportsMap[subpath] !== undefined) {
      const found = pickExportTypes(exportsMap[subpath]);
      if (found) return found;
    }
    if (subpath === ".") {
      const direct = pickExportTypes(exportsMap);
      if (direct) return direct;
    }
  }
  if (subpath === ".") {
    if (typeof pkg.types === "string") return pkg.types;
    if (typeof pkg.typings === "string") return pkg.typings;
    return "index.d.ts";
  }
  const clean = subpath.replace(/^\.\//, "");
  return clean.endsWith(".d.ts") ? clean : clean + ".d.ts";
}

type PkgReader = {
  baseDir: string;
  readRel: (relPosix: string) => string | undefined;
};

function locatePackageReader(
  source: DtsSource,
  consumer: string,
  pkgRoot: string,
): PkgReader | undefined {
  const candidates = [pkgRoot, typesPackageName(pkgRoot)];
  if (source.virtualFiles) {
    const vFiles = source.virtualFiles;
    for (const pkg of candidates) {
      const prefix = `node_modules/${pkg}/`;
      const hasAny = Object.keys(vFiles).some((k) => k.startsWith(prefix));
      if (!hasAny) continue;
      return {
        baseDir: prefix,
        readRel: (relPosix) => {
          const norm = path.posix.normalize(relPosix).replace(/^\.\//, "");
          if (norm.startsWith("..") || norm.startsWith("/")) return undefined;
          return vFiles[prefix + norm];
        },
      };
    }
  }
  if (source.rootDir) {
    const rootAbs = path.resolve(source.rootDir);
    let cur = consumer ? path.resolve(rootAbs, consumer) : rootAbs;
    for (let i = 0; i < 16; i++) {
      for (const pkg of candidates) {
        const pkgDir = path.join(cur, "node_modules", ...pkg.split("/"));
        const st = fs.lstatSync(pkgDir, { throwIfNoEntry: false });
        if (st && (st.isDirectory() || st.isSymbolicLink())) {
          let realPkgDir: string;
          try {
            realPkgDir = fs.realpathSync(pkgDir);
          } catch {
            continue;
          }
          return {
            baseDir: realPkgDir,
            readRel: (relPosix) => {
              const norm = path.posix.normalize(relPosix).replace(/^\.\//, "");
              if (norm.startsWith("..") || norm.startsWith("/")) return undefined;
              const abs = path.resolve(realPkgDir, norm);
              if (abs !== realPkgDir && !abs.startsWith(realPkgDir + path.sep))
                return undefined;
              return readDiskRegular(abs);
            },
          };
        }
      }
      if (cur === rootAbs) break;
      const parent = path.dirname(cur);
      if (parent === cur) break;
      cur = parent;
    }
  }
  return undefined;
}

function resolveDtsRelPath(
  reader: PkgReader,
  fromRel: string,
  specifier: string,
): { rel: string; text: string } | undefined {
  if (!specifier.startsWith(".")) return undefined;
  const baseDir = path.posix.dirname(fromRel);
  const isDts = /\.d\.[cm]?ts$/i.test(specifier);
  const stripped = isDts ? specifier : specifier.replace(/\.[cm]?[jt]s$/i, "");
  const raw = path.posix.normalize(path.posix.join(baseDir, stripped));
  const tries = isDts
    ? [raw]
    : [
        raw + ".d.ts",
        raw + ".d.mts",
        raw + ".d.cts",
        path.posix.join(raw, "index.d.ts"),
        path.posix.join(raw, "index.d.mts"),
      ];
  for (const rel of tries) {
    const text = reader.readRel(rel);
    if (text !== undefined) return { rel, text };
  }
  return undefined;
}

export {
  splitPackageSpecifier,
  extractPkgTypesRel,
  type PkgReader,
  locatePackageReader,
  resolveDtsRelPath,
};
