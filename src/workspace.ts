import fs from "node:fs";
import path from "node:path";
import ignore from "ignore";
import type { Files } from "./language";
import { sourceFile } from "./model";
import {
  meta,
  FILE_LIMIT,
  eligible,
  input,
  stat,
  read,
  plain,
  type Extensions,
  inScope,
} from "./workspace/paths";
import { git, unignored } from "./workspace/git";
import { type Limits, addSource } from "./workspace/limits";
export { config } from "./workspace/config";
export type { Config } from "./workspace/config";
export {
  workingCommit,
  readStagedFile,
  listStagedFiles,
} from "./workspace/git";
export { compiledText, omitted, leftOut } from "./workspace/limits";
export type { Omitted } from "./workspace/limits";
export { state } from "./workspace/state";

function discover(root: string, proposed: string | undefined) {
  const list: string[] = [];
  const gitProject = !!stat(path.join(root, ".git"));
  if (gitProject) {
    const files = git(root, [
      "ls-files",
      "-z",
      "--cached",
      "--others",
      "--exclude-standard",
    ])
      .toString()
      .split("\0")
      .filter(eligible);
    if (proposed) files.push(proposed);
    const folders = new Map([[".", true]]);
    return unignored(root, [...new Set(files)]).filter((f) =>
      plain(root, f, folders),
    );
  }
  const guards: ((s: string) => boolean)[] = [];
  function visit(dir: string) {
    const prefix = dir ? dir + "/" : "";
    const rules = path.join(root, dir, ".gitignore");
    const matcher = ignore().add(stat(rules)?.isFile() ? read(rules) : "");
    guards.push((s) => matcher.ignores(s.slice(prefix.length)));
    for (const ent of fs.readdirSync(path.join(root, dir), {
      withFileTypes: true,
    })) {
      const name = prefix + ent.name;
      if (
        !eligible(name) ||
        ent.isSymbolicLink() ||
        guards.some((test) => test(name + (ent.isDirectory() ? "/" : "")))
      )
        continue;
      if (ent.isDirectory()) visit(name);
      else if (ent.isFile()) list.push(name);
    }
    if (
      proposed &&
      proposed.startsWith(prefix) &&
      !guards.some((test) => test(proposed))
    )
      list.push(proposed);
    guards.pop();
  }
  visit("");
  if (proposed) {
    const parts = proposed.split("/");
    const check = parts.some((_, i) => {
      const file = path.join(root, ...parts.slice(0, i), ".gitignore");
      return (
        stat(file)?.isFile() &&
        ignore().add(read(file)).ignores(parts.slice(i).join("/"))
      );
    });
    if (check) return list.filter((f) => f !== proposed);
  }
  return [...new Set(list)];
}
export function listFiles(root: string, extensions: Extensions) {
  return extensions.length
    ? discover(root, undefined).filter((file) =>
        extensions.some((ext) => file.endsWith("." + ext)),
      )
    : [];
}
export const countFiles = (root: string, extensions: Extensions) =>
  listFiles(root, extensions).length;
function markDirectories(files: Files, directories: Set<string>) {
  const represented = new Set<string>();
  for (const file of Object.keys(files)) {
    for (
      let dir = path.posix.dirname(file);
      dir !== "." && !represented.has(dir);
      dir = path.posix.dirname(dir)
    )
      represented.add(dir);
  }
  // A trailing slash records directory presence without exposing file names
  // or bytes from outside the source and pack input domains.
  for (const dir of directories)
    if (dir !== "." && !represented.has(dir)) files[dir + "/"] ??= "";
}
export function snapshot(
  root: string,
  proposed?: string,
  extra: Extensions = [],
  documents: Extensions = [],
  limits: Limits = {},
): Files {
  if (
    proposed &&
    (!inScope(proposed, extra, documents) || !plain(root, proposed))
  )
    throw Error("Excluded or unsupported edit target");
  const names = discover(root, proposed).sort();
  if (proposed && !names.includes(proposed)) throw Error("Ignored edit target");
  const result: Files = Object.create(null);
  const directories = new Set<string>();
  const sizes = new Map<string, number>();
  for (const file of names) {
    const abs = path.join(root, file);
    const st = stat(abs);
    if (!st) continue;
    if (!inScope(file, extra, documents)) {
      if (st.isFile()) directories.add(path.posix.dirname(file));
      continue;
    }
    if (!st.isFile()) throw Error("Invalid source path");
    if (!input(file, documents)) {
      result[file] = "";
      continue;
    }
    if (sourceFile(file)) sizes.set(file, st.size);
    else result[file] = read(abs);
  }
  const load = (file: string) => read(path.join(root, file));
  addSource(result, directories, sizes, load, limits);
  markDirectories(result, directories);
  return result;
}
export function staged(
  root: string,
  index: boolean,
  extra: Extensions = [],
  documents: Extensions = [],
  limits: Limits = {},
): Files {
  if (!stat(path.join(root, ".git"))) throw Error("Run staged at the Git root");
  if (
    !index &&
    !git(root, ["rev-parse", "--verify", "--quiet", "HEAD"], undefined, [0, 1])
      .length
  )
    return {};
  const entries = git(
    root,
    index ? ["ls-files", "-s", "-z"] : ["ls-tree", "-r", "-z", "HEAD"],
  )
    .toString()
    .split("\0");
  const blobs = new Map<string, string>();
  for (const row of entries) {
    if (!row) continue;
    const sep = row.indexOf("\t"),
      file = row.slice(sep + 1),
      parts = row.slice(0, sep).split(" ");
    if (index && parts[2] !== "0") throw Error("Unmerged Git index");
    if (!eligible(file) || !["100644", "100755"].includes(parts[0])) continue;
    blobs.set(file, parts[index ? 1 : 2]);
  }
  const all = unignored(root, [...blobs.keys()]).sort();
  const files: string[] = [];
  const result: Files = Object.create(null);
  const directories = new Set<string>();
  for (const file of all) {
    if (!inScope(file, extra, documents)) {
      directories.add(path.posix.dirname(file));
      continue;
    }
    result[file] = "";
    if (input(file, documents)) files.push(file);
  }
  markDirectories(result, directories);
  if (!files.length) return result;
  const data = git(
    root,
    ["cat-file", "--batch"],
    files.map((f) => blobs.get(f)).join("\n") + "\n",
  );
  let offset = 0;
  const texts = new Map<string, Buffer>();
  for (const f of files) {
    const end = data.indexOf(10, offset);
    const [oid, type, size] = data.toString("ascii", offset, end).split(" ");
    if (
      oid !== blobs.get(f) ||
      type !== "blob" ||
      !Number.isSafeInteger(+size) ||
      (+size > FILE_LIMIT && !sourceFile(f))
    )
      throw Error("Invalid Git blob");
    offset = end + 1;
    const blob = data.subarray(offset, offset + Number(size));
    if (sourceFile(f)) texts.set(f, blob);
    else result[f] = blob.toString("utf8");
    offset += Number(size) + 1;
  }
  for (const f of texts.keys()) delete result[f];
  addSource(
    result,
    directories,
    new Map([...texts].map(([f, blob]) => [f, blob.length])),
    (f) => texts.get(f)!.toString("utf8"),
    limits,
  );
  markDirectories(result, directories);
  return result;
}
// Where a path leads through links, also when its last parts do not exist yet.
const real = (file: string): string =>
  fs.existsSync(file)
    ? fs.realpathSync.native(file)
    : path.join(real(path.dirname(file)), path.basename(file));
// The project path of a file that the engine reads, or undefined. An edit of
// any other file is not ours to stop, except the settings of this tool.
export function target(
  root: string,
  absolute: string,
  extra: Extensions = [],
  documents: Extensions = [],
) {
  if (!path.isAbsolute(absolute)) throw Error("Expected absolute path");
  const inside = (from: string, to: string) =>
    path.relative(from, to).split(path.sep).join("/");
  const direct = inside(root, absolute);
  const linked = inside(real(root), real(absolute));
  for (const file of [direct, linked])
    if (file.split("/")[0].toLowerCase() === meta)
      throw Error("Protected: only the owner changes " + meta);
  // The project can be opened through a link, such as /tmp on macOS.
  const rel = direct.startsWith("../") ? linked : direct;
  if (!inScope(rel, extra, documents) || !plain(root, rel)) return;
  const listed = stat(path.join(root, ".git"))
    ? unignored(root, [rel])
    : discover(root, rel);
  return listed.includes(rel) ? rel : undefined;
}
export const analyzedFile = input;
export function overlay(
  files: Files,
  file: string,
  tool: string,
  args: Record<string, unknown>,
) {
  const old = files[file];
  let content = args.content;
  if (tool === "Edit") {
    const { old_string: a, new_string: b, replace_all: all } = args;
    if (
      typeof a !== "string" ||
      typeof b !== "string" ||
      (all !== undefined && typeof all !== "boolean") ||
      old === undefined ||
      !a ||
      !old.includes(a) ||
      (!all && old.indexOf(a) !== old.lastIndexOf(a))
    )
      throw Error("Stale, empty or ambiguous Edit");
    content = all ? old.split(a).join(b) : old.replace(a, () => b);
  }
  if (
    typeof content !== "string" ||
    Buffer.byteLength(content) > FILE_LIMIT
  )
    throw Error("Invalid Write");
  return { ...files, [file]: content };
}

export function reviewed(root: string) {
  const target = path.join(root, meta, "map.json");
  if (!stat(target)) return;
  const data = JSON.parse(read(target));
  if (!Array.isArray(data)) throw Error("Expected a reviewed map array");
  return data;
}
