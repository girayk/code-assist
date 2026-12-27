import { append } from "./model";
import fs from "node:fs";
import path from "node:path";
import {
  type MetaRecord,
  type MapRecord,
  type ProjectMap,
  cmpStr,
  sortMapRecords,
  formatMapJsonl,
  parseMapJsonl,
} from "./map-store/records";
export {
  sortMapRecords,
  formatMapJsonl,
  parseMapJsonl,
} from "./map-store/records";
export type {
  ParamShape,
  ReturnKind,
  ReturnShape,
  MetaRecord,
  FileRecord,
  EntityRecord,
  RepositoryRecord,
  MethodRecord,
  MapRecord,
  ProjectMap,
} from "./map-store/records";
export { queryMap, summarizeMapRecords } from "./map-store/query";
export type { MapQuery } from "./map-store/query";

export type MapShardOptions = {
  sharded?: boolean;
  shardThreshold?: number;
};

export const DEFAULT_SHARD_THRESHOLD = 5000;

export function defaultMapPath(root: string): string {
  return path.join(root, ".code-assist", "map.jsonl");
}

export function defaultMapDir(root: string): string {
  return path.join(root, ".code-assist", "map");
}

export function shardRelPath(consumer: string): string {
  if (consumer === "") return ".code-assist/map/_root.jsonl";
  const clean = consumer.replace(/\\/g, "/");
  if (
    clean.startsWith("/") ||
    clean.endsWith("/") ||
    clean.includes("\0") ||
    clean.includes("\\")
  ) {
    throw Error("Invalid consumer name for map shard: " + consumer);
  }
  const parts = clean.split("/");
  for (const part of parts) {
    if (!part || part === "." || part === ".." || part.endsWith(".jsonl")) {
      throw Error("Invalid consumer segment for map shard: " + consumer);
    }
  }
  if (parts.length === 1 && parts[0] === "_root") {
    throw Error("Reserved consumer name for map shard: _root");
  }
  return `.code-assist/map/${parts.join("/")}.jsonl`;
}

export function shouldShardMap(
  records: readonly MapRecord[],
  options?: MapShardOptions,
): boolean {
  if (options?.sharded === true) return true;
  if (options?.sharded === false) return false;
  const threshold = options?.shardThreshold ?? DEFAULT_SHARD_THRESHOLD;
  if (records.length < threshold) return false;
  const consumers = new Set<string>();
  for (const r of records) {
    consumers.add(r.consumer);
    if (consumers.size > 1) return true;
  }
  return false;
}

export function renderProjectMapFiles(
  meta: MetaRecord,
  records: readonly MapRecord[],
  options?: MapShardOptions,
): { mode: "single" | "sharded"; files: Record<string, string> } {
  const baseMeta: MetaRecord = {
    kind: "meta",
    version: 2,
    ...(meta.packRelease ? { packRelease: meta.packRelease } : {}),
  };
  if (!shouldShardMap(records, options)) {
    return {
      mode: "single",
      files: {
        ".code-assist/map.jsonl": formatMapJsonl(baseMeta, records),
      },
    };
  }
  const byConsumer = new Map<string, MapRecord[]>();
  for (const r of records) {
    let list = byConsumer.get(r.consumer);
    if (!list) {
      list = [];
      byConsumer.set(r.consumer, list);
    }
    list.push(r);
  }
  if (!byConsumer.size) byConsumer.set("", []);
  const files: Record<string, string> = {};
  for (const consumer of [...byConsumer.keys()].sort(cmpStr)) {
    const rel = shardRelPath(consumer);
    const shardMeta: MetaRecord = { ...baseMeta, consumer };
    files[rel] = formatMapJsonl(shardMeta, byConsumer.get(consumer)!);
  }
  return { mode: "sharded", files };
}

function collectShardFiles(dir: string, relPrefix: string): string[] {
  const st = fs.lstatSync(dir, { throwIfNoEntry: false });
  if (!st) return [];
  if (!st.isDirectory()) throw Error("Invalid map shard directory: " + relPrefix);
  const found: string[] = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.isSymbolicLink()) continue;
    const childRel = relPrefix ? `${relPrefix}/${ent.name}` : ent.name;
    const childAbs = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      append(found, collectShardFiles(childAbs, childRel));
    } else if (ent.isFile() && ent.name.endsWith(".jsonl")) {
      found.push(childRel);
    }
  }
  return found.sort(cmpStr);
}

function pruneEmptyDirs(dir: string, stopAt: string): void {
  if (path.resolve(dir) === path.resolve(stopAt)) return;
  const entries = fs.readdirSync(dir);
  if (entries.length === 0) {
    fs.rmdirSync(dir);
    pruneEmptyDirs(path.dirname(dir), stopAt);
  }
}

export type LoadedProjectMap = {
  mode: "single" | "sharded";
  files: Record<string, string>;
  map: ProjectMap;
};

export function readProjectMap(
  root: string,
  options?: { filePath?: string; consumer?: string },
): LoadedProjectMap | undefined {
  if (options?.filePath) {
    const st = fs.lstatSync(options.filePath, { throwIfNoEntry: false });
    if (!st) return undefined;
    if (st.isSymbolicLink()) throw Error("Refusing to read symlink map path");
    if (st.isDirectory()) {
      const rels = collectShardFiles(options.filePath, "");
      if (!rels.length) return undefined;
      const files: Record<string, string> = {};
      const allRecords: MapRecord[] = [];
      let packRelease: string | undefined;
      for (const rel of rels) {
        const abs = path.join(options.filePath, rel);
        const raw = readRegularFile(abs);
        if (raw === undefined) continue;
        const parsed = parseMapJsonl(raw);
        if (parsed.meta.packRelease) packRelease = parsed.meta.packRelease;
        files[rel] = raw;
        append(allRecords, parsed.records);
      }
      return {
        mode: "sharded",
        files,
        map: {
          meta: {
            kind: "meta",
            version: 2,
            ...(packRelease ? { packRelease } : {}),
          },
          records: sortMapRecords(allRecords),
        },
      };
    }
    const raw = readRegularFile(options.filePath);
    if (raw === undefined) return undefined;
    const rel = path.relative(root, options.filePath).replace(/\\/g, "/");
    return {
      mode: "single",
      files: { [rel]: raw },
      map: parseMapJsonl(raw),
    };
  }
  const shardDir = defaultMapDir(root);
  const shardStat = fs.lstatSync(shardDir, { throwIfNoEntry: false });
  if (shardStat && shardStat.isDirectory()) {
    if (options?.consumer !== undefined) {
      const rel = shardRelPath(options.consumer);
      const abs = path.join(root, rel);
      const raw = readRegularFile(abs);
      if (raw === undefined) {
        return {
          mode: "sharded",
          files: {},
          map: { meta: { kind: "meta", version: 2 }, records: [] },
        };
      }
      const parsed = parseMapJsonl(raw);
      return {
        mode: "sharded",
        files: { [rel]: raw },
        map: {
          meta: {
            kind: "meta",
            version: 2,
            ...(parsed.meta.packRelease
              ? { packRelease: parsed.meta.packRelease }
              : {}),
          },
          records: parsed.records,
        },
      };
    }
    const rels = collectShardFiles(shardDir, ".code-assist/map");
    if (rels.length) {
      const files: Record<string, string> = {};
      const allRecords: MapRecord[] = [];
      let packRelease: string | undefined;
      for (const rel of rels) {
        const abs = path.join(root, rel);
        const raw = readRegularFile(abs);
        if (raw === undefined) continue;
        const parsed = parseMapJsonl(raw);
        if (parsed.meta.packRelease) packRelease = parsed.meta.packRelease;
        files[rel] = raw;
        append(allRecords, parsed.records);
      }
      return {
        mode: "sharded",
        files,
        map: {
          meta: {
            kind: "meta",
            version: 2,
            ...(packRelease ? { packRelease } : {}),
          },
          records: sortMapRecords(allRecords),
        },
      };
    }
  }
  const single = readMapJsonl(root);
  if (!single) return undefined;
  return {
    mode: "single",
    files: { ".code-assist/map.jsonl": single.raw },
    map: single.map,
  };
}

function writeAtomicTextFile(filePath: string, content: string): void {
  const dir = path.dirname(filePath);
  const dirStat = fs.lstatSync(dir, { throwIfNoEntry: false });
  if (!dirStat) fs.mkdirSync(dir, { recursive: true, mode: 0o755 });
  else if (!dirStat.isDirectory()) throw Error("Invalid map directory path");
  const existing = fs.lstatSync(filePath, { throwIfNoEntry: false });
  if (existing && !existing.isFile())
    throw Error("Refusing to overwrite non-file map path");
  const tmp = filePath + ".tmp";
  let fd: number;
  try {
    fd = fs.openSync(tmp, "wx", 0o644);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "EEXIST") {
      throw Error("Map write in progress. Retry if a previous write was interrupted.");
    }
    throw err;
  }
  let published = false;
  try {
    try {
      fs.writeFileSync(fd, content, "utf8");
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmp, filePath);
    published = true;
  } finally {
    if (!published) fs.unlinkSync(tmp);
  }
}

export function writeProjectMap(
  root: string,
  meta: MetaRecord,
  records: readonly MapRecord[],
  options?: MapShardOptions,
): {
  mode: "single" | "sharded";
  files: Record<string, string>;
  writtenFiles: string[];
  removedFiles: string[];
} {
  const rendered = renderProjectMapFiles(meta, records, options);
  const writtenFiles: string[] = [];
  const removedFiles: string[] = [];
  if (rendered.mode === "single") {
    const singlePath = defaultMapPath(root);
    const content = rendered.files[".code-assist/map.jsonl"];
    const existing = readRegularFile(singlePath);
    if (existing !== content) {
      writeAtomicTextFile(singlePath, content);
      writtenFiles.push(".code-assist/map.jsonl");
    }
    const shardDir = defaultMapDir(root);
    const shardStat = fs.lstatSync(shardDir, { throwIfNoEntry: false });
    if (shardStat && shardStat.isDirectory()) {
      for (const rel of collectShardFiles(shardDir, ".code-assist/map")) {
        const abs = path.join(root, rel);
        fs.unlinkSync(abs);
        removedFiles.push(rel);
        pruneEmptyDirs(path.dirname(abs), path.join(root, ".code-assist"));
      }
    }
    return {
      mode: "single",
      files: rendered.files,
      writtenFiles,
      removedFiles,
    };
  }
  const shardDir = defaultMapDir(root);
  const existingShards = new Set(
    fs.lstatSync(shardDir, { throwIfNoEntry: false })?.isDirectory()
      ? collectShardFiles(shardDir, ".code-assist/map")
      : [],
  );
  for (const [rel, content] of Object.entries(rendered.files)) {
    const abs = path.join(root, rel);
    const prev = readRegularFile(abs);
    if (prev !== content) {
      writeAtomicTextFile(abs, content);
      writtenFiles.push(rel);
    }
    existingShards.delete(rel);
  }
  for (const staleRel of [...existingShards].sort(cmpStr)) {
    const abs = path.join(root, staleRel);
    fs.unlinkSync(abs);
    removedFiles.push(staleRel);
    pruneEmptyDirs(path.dirname(abs), shardDir);
  }
  const singlePath = defaultMapPath(root);
  const singleStat = fs.lstatSync(singlePath, { throwIfNoEntry: false });
  if (singleStat && singleStat.isFile()) {
    fs.unlinkSync(singlePath);
    removedFiles.push(".code-assist/map.jsonl");
  }
  return {
    mode: "sharded",
    files: rendered.files,
    writtenFiles,
    removedFiles,
  };
}

export function mapFilesEqual(
  a: Record<string, string> | undefined,
  b: Record<string, string>,
): boolean {
  if (!a) return false;
  const keysA = Object.keys(a).sort(cmpStr);
  const keysB = Object.keys(b).sort(cmpStr);
  if (keysA.length !== keysB.length) return false;
  for (let i = 0; i < keysA.length; i++) {
    if (keysA[i] !== keysB[i] || a[keysA[i]] !== b[keysB[i]]) return false;
  }
  return true;
}

function readRegularFile(file: string): string | undefined {
  const st = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!st) return undefined;
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const fst = fs.fstatSync(fd);
    if (!fst.isFile() || fst.size > 32 * 1024 * 1024) {
      throw Error("Invalid or oversized project map");
    }
    return fs.readFileSync(fd, "utf8");
  } finally {
    fs.closeSync(fd);
  }
}

export function readMapJsonl(
  root: string,
  filePath = defaultMapPath(root),
): { raw: string; map: ProjectMap } | undefined {
  const raw = readRegularFile(filePath);
  if (raw === undefined) return undefined;
  return { raw, map: parseMapJsonl(raw) };
}

export function writeMapJsonl(
  root: string,
  meta: MetaRecord,
  records: readonly MapRecord[],
  filePath = defaultMapPath(root),
): string {
  const content = formatMapJsonl(meta, records);
  writeAtomicTextFile(filePath, content);
  return content;
}
