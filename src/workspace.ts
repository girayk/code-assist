import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import ignore from "ignore";
import { z } from "zod";
import type { Files } from "./language";
import { hash, largeText, longLines, sourceFile } from "./model";
import { consumers, leaveOut, owner, unchecked } from "./packages";
import { DEFAULT_REGISTRY } from "./registry";

const registryPin = z.object({
  url: z.string().url().optional(),
  release: z.string().min(1).max(128).regex(/^[a-zA-Z0-9._-]+$/).optional(),
  indexSha256: z.string().regex(/^[0-9a-f]{64}$/).optional(),
  publicKey: z.string().min(32).max(2048).optional(),
  autoSync: z.boolean().default(false),
  autoUpdateHours: z
    .union([
      z.literal(0),
      z.literal(1),
      z.literal(3),
      z.literal(6),
      z.literal(12),
      z.literal(24),
    ])
    .default(0),
  timeoutMs: z.number().int().positive().max(60000).optional(),
});
const schema = z
  .object({
    enabled: z.boolean(),
    required: z.array(z.string().min(1)).default([]),
    budget: z.number().int().positive().max(10000000).optional(),
    exclude: z.array(z.string().min(1)).max(256).default([]),
    documentation: z.boolean().default(true),
    autoUpdateMap: z.boolean().default(false),
    confirmShell: z.boolean().default(false),
    showUnknown: z.boolean().default(false),
    registry: registryPin
      .strict()
      .superRefine((val, ctx) => {
        const hasAny =
          val.url !== undefined ||
          val.release !== undefined ||
          val.indexSha256 !== undefined ||
          val.publicKey !== undefined;
        if (!hasAny) return;
        const hasBase = val.url !== undefined && val.release !== undefined;
        const hasTrust =
          val.indexSha256 !== undefined || val.publicKey !== undefined;
        if (!hasBase || !hasTrust) {
          ctx.addIssue({
            code: "custom",
            message:
              "Provide registry.url and registry.release with indexSha256 and/or publicKey, or omit all to use the default pin",
          });
        }
      })
      .transform((val) => {
        const isCustom =
          val.url !== undefined ||
          val.release !== undefined ||
          val.indexSha256 !== undefined ||
          val.publicKey !== undefined;
        return {
          url: val.url ?? DEFAULT_REGISTRY.url,
          release: val.release ?? DEFAULT_REGISTRY.release,
          indexSha256: isCustom ? val.indexSha256 : DEFAULT_REGISTRY.indexSha256,
          publicKey: isCustom ? val.publicKey : DEFAULT_REGISTRY.publicKey,
          autoSync: val.autoSync,
          autoUpdateHours: val.autoUpdateHours,
          timeoutMs: val.timeoutMs,
        };
      })
      .optional(),
  })
  .strict();
export type Config = z.infer<typeof schema>;
const meta = ".code-assist";
const MB = 1024 * 1024;
// The source that one run analyzes. It takes about a second and 40 MB of memory
// per MB, and a hook has only a few minutes.
const SOURCE_LIMIT = 96 * MB;
const FILE_LIMIT = 16 * MB;
const eligible = (file: string) =>
  !file
    .split("/")
    .some(
      (part) =>
        !part ||
        part === "." ||
        part === ".." ||
        part.toLowerCase() === ".git" ||
        part.toLowerCase() === meta ||
        part.toLowerCase() === "node_modules" ||
        /^\.env($|\.)/i.test(part) ||
        /\.env$/i.test(part),
    ) && !file.includes("\\");
const input = (file: string, documents: readonly string[] = []) =>
  eligible(file) &&
  (sourceFile(file) ||
    documents.includes(path.posix.basename(file)) ||
    [
      "package.json",
      "package-lock.json",
      "pnpm-lock.yaml",
      "yarn.lock",
      "bun.lock",
    ].includes(path.posix.basename(file)) ||
    /^tsconfig(\..+)?\.json$/i.test(path.posix.basename(file)));
const stat = (f: string) => fs.lstatSync(f, { throwIfNoEntry: false });
function read(file: string, limit = FILE_LIMIT) {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.size > limit)
      throw Error("Invalid or oversized input");
    return fs.readFileSync(fd, "utf8");
  } finally {
    fs.closeSync(fd);
  }
}
export function config(root: string) {
  const dir = path.join(root, meta);
  if (!stat(dir)) return;
  if (!stat(dir)?.isDirectory())
    throw Error("Invalid project control directory");
  const file = path.join(dir, "config.json");
  if (!stat(file)) return;
  const cfg = schema.parse(JSON.parse(read(file)));
  return cfg.enabled ? cfg : undefined;
}
// The first read of a large repository from a cold disk takes longer than ten
// seconds. The hooks have 300.
const GIT_TIMEOUT = 60_000;
function git(root: string, args: string[], stdin?: string, codes = [0]) {
  const run = spawnSync(
    "git",
    ["-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null", ...args],
    {
      cwd: root,
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        GIT_OPTIONAL_LOCKS: "0",
        GIT_NO_LAZY_FETCH: "1",
        GIT_TERMINAL_PROMPT: "0",
        ...(process.env.GIT_INDEX_FILE
          ? { GIT_INDEX_FILE: process.env.GIT_INDEX_FILE }
          : {}),
      },
      input: stdin,
      timeout: GIT_TIMEOUT,
      maxBuffer: 1024 * MB,
    },
  );
  if (run.status === null || !codes.includes(run.status))
    throw Error("Git failed during " + args[0]);
  return run.stdout;
}
function unignored(root: string, paths: string[]) {
  if (!paths.length) return [];
  const ignored = new Set(
    git(
      root,
      ["check-ignore", "--no-index", "--stdin", "-z"],
      paths.join("\0") + "\0",
      [0, 1],
    )
      .toString()
      .split("\0"),
  );
  return paths.filter((f) => !ignored.has(f));
}
// No part of the path is a link. `folders` keeps the answers of one reading of
// the project, as its files share their folders.
function plain(
  root: string,
  file: string,
  folders = new Map<string, boolean>([[".", true]]),
): boolean {
  const folder = path.posix.dirname(file);
  let known = folders.get(folder);
  if (known === undefined)
    folders.set(folder, (known = plain(root, folder, folders)));
  return known && !stat(path.join(root, file))?.isSymbolicLink();
}
type Extensions = readonly string[];
const inScope = (file: string, extra: Extensions, documents: Extensions) =>
  input(file, documents) ||
  (eligible(file) && extra.some((ext) => file.endsWith("." + ext)));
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
// The commit of the working folder, if there is one.
export function workingCommit(root: string) {
  try {
    const commit = git(root, ["rev-parse", "HEAD"]).toString().trim();
    const changed = git(root, [
      "status",
      "--porcelain",
      "-z",
      "--",
      ".",
      ":(exclude)" + meta,
    ]);
    return { commit, changed: changed.length > 0 };
  } catch {
    return undefined;
  }
}
// The compiler decides, and only the engine bundle contains it. Load it for the
// few files that need it. One run reads the project twice, before and after the
// analysis, and the answer follows from the text alone.
const compiled = new Map<string, boolean>();
export const compiledText = (text: string) => {
  if (!text.includes("\uFFFD") && !longLines(text) && !largeText(text))
    return false;
  let known = compiled.get(text);
  if (known === undefined) {
    const engine = require("./engine.cjs") as typeof import("./engine");
    compiled.set(text, (known = engine.compiledText(text)));
  }
  return known;
};
export type Omitted = {
  // Files that look like source but are bundler output or binary.
  compiled: string[];
  // Files over the size limit.
  large: string[];
  // Files that a setting excludes.
  excluded: string[];
  // Packages that do not fit into one run, with their size in MB.
  packages: { name: string; size: number }[];
};
type Limits = { exclude?: readonly string[]; limit?: number };
const omissions = new WeakMap<Files, Omitted>();
const nothing: Omitted = { compiled: [], large: [], excluded: [], packages: [] };
export const omitted = (files: Files) => omissions.get(files) ?? nothing;
// Why the source of a file is not in the view.
export function leftOut(
  files: Files,
  file: string,
  exclude?: readonly string[],
): string | undefined {
  const { compiled, large } = omitted(files);
  if (matching(exclude)(file)) return "Excluded in the settings, not checked.";
  if (compiled.includes(file)) return "Bundled or binary file, not checked.";
  if (large.includes(file)) return "File over 16 MB, not checked.";
  const roots = [...consumers(files, Object.keys(files)).keys()].sort(
    (a, b) => b.length - a.length,
  );
  const reason = unchecked(files, owner(roots, file) ?? "");
  return reason && sourceFile(file) ? reason + "." : undefined;
}
const matching = (exclude: readonly string[] = []) => {
  const rules = ignore().add([...exclude]);
  return (file: string) => exclude.length > 0 && rules.ignores(file);
};
// Leave out the smallest package that makes the rest fit, or the largest ones
// when no single package is enough.
function fit(files: Files, sizes: Map<string, number>, limit: number) {
  const roots = [...consumers(files, Object.keys(files)).keys()].sort(
    (a, b) => b.length - a.length,
  );
  const groups = new Map<string, string[]>();
  const totals = new Map<string, number>();
  let total = 0;
  for (const [file, size] of sizes) {
    const root = owner(roots, file) ?? "";
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root)!.push(file);
    totals.set(root, (totals.get(root) ?? 0) + size);
    total += size;
  }
  const order = [...totals].sort(
    (a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1),
  );
  const out: { name: string; size: number; files: string[] }[] = [];
  while (total > limit) {
    const enough = order.findLastIndex((x) => x[1] >= total - limit);
    const [[name, size]] = order.splice(Math.max(enough, 0), 1);
    total -= size;
    out.push({ name, size, files: groups.get(name)! });
  }
  return out;
}
// Add the source files to a view of the other files.
function addSource(
  files: Files,
  directories: Set<string>,
  sizes: Map<string, number>,
  load: (file: string) => string,
  { exclude, limit = SOURCE_LIMIT }: Limits,
) {
  const out: Omitted = { compiled: [], large: [], excluded: [], packages: [] };
  const drop = (file: string, list?: string[]) => {
    sizes.delete(file);
    delete files[file];
    directories.add(path.posix.dirname(file));
    list?.push(file);
  };
  const reduce = (max: number) => {
    for (const { name, size, files: own } of fit(files, sizes, max)) {
      for (const file of own) drop(file);
      const mb = Math.ceil(size / MB);
      out.packages.push({ name: name || ".", size: mb });
      leaveOut(
        files,
        name,
        "Package not checked: too much source for one run (" + mb + " MB)",
      );
    }
  };
  const excluded = matching(exclude);
  for (const [file, size] of [...sizes])
    if (excluded(file)) drop(file, out.excluded);
    else if (size > FILE_LIMIT) drop(file, out.large);
  // Never read more than this. What is read can still shrink.
  reduce(1024 * MB);
  for (const file of [...sizes.keys()]) {
    const text = load(file);
    if (compiledText(text)) drop(file, out.compiled);
    else {
      files[file] = text;
      sizes.set(file, text.length);
    }
  }
  reduce(limit);
  // Rules must not judge a package by files that a setting hides completely.
  if (out.excluded.length) {
    const roots = [...consumers(files, Object.keys(files)).keys()].sort(
      (a, b) => b.length - a.length,
    );
    const left = new Set([...sizes.keys()].map((file) => owner(roots, file)));
    for (const root of new Set(out.excluded.map((file) => owner(roots, file))))
      if (root !== undefined && !left.has(root))
        leaveOut(files, root, "Package not checked: excluded in the settings");
  }
  omissions.set(files, out);
}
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
export function state(root: string, session: string) {
  if (!session) throw Error("Missing session identity");
  const dir = path.join(root, meta, "state");
  if (!stat(dir)) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (!stat(dir)?.isDirectory()) throw Error("Invalid state path");
  const exclude = path.join(dir, ".gitignore");
  if (!stat(exclude)) {
    try {
      fs.writeFileSync(exclude, "*\n", { flag: "wx" });
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    }
  }
  const file = (key: string) =>
    path.join(dir, hash(session + "\0" + key) + ".json");
  function get(key: string) {
    const f = file(key);
    // The engine wrote this file. Its size grows with the project.
    return stat(f) ? JSON.parse(read(f, Infinity)) : undefined;
  }
  function verify(key: string, expected: unknown) {
    if (JSON.stringify(get(key)) !== JSON.stringify(expected))
      throw Error(
        "Session changed during analysis. Retry against the current session.",
      );
  }
  const busy = () =>
    Error(
      "Session write in progress. Retry or start a new session if interrupted.",
    );
  function save(key: string, prepare: () => unknown, guarded: boolean) {
    const dest = file(key);
    // A guarded writer holds the only staging path for this session key
    // from preparation through publication. Receipts are idempotent.
    const tmp = dest + (guarded ? "" : "." + process.pid) + ".tmp";
    let fd: number;
    try {
      fd = fs.openSync(tmp, "wx", 0o600);
    } catch (error) {
      if (guarded && (error as NodeJS.ErrnoException).code === "EEXIST")
        throw busy();
      throw error;
    }
    let published = false;
    try {
      try {
        const contents = prepare();
        if (contents === undefined) return;
        fs.writeFileSync(fd, JSON.stringify(contents));
      } finally {
        fs.closeSync(fd);
      }
      fs.renameSync(tmp, dest);
      published = true;
    } finally {
      if (!published) fs.unlinkSync(tmp);
    }
  }
  return {
    get,
    verify(key: string, expected: unknown) {
      // A read-only preflight must not approve an edit when the matching
      // post-action scan already has no available publication stage.
      if (stat(file(key) + ".tmp")) throw busy();
      verify(key, expected);
    },
    set(key: string, contents: unknown) {
      save(key, () => contents, false);
    },
    replace(key: string, expected: unknown, contents: unknown) {
      save(
        key,
        () => {
          verify(key, expected);
          return contents;
        },
        true,
      );
    },
    update<T>(
      key: string,
      prepare: () => { expected: unknown; contents?: unknown; result: T },
    ): T {
      let result!: T;
      save(
        key,
        () => {
          const change = prepare();
          verify(key, change.expected);
          result = change.result;
          return change.contents;
        },
        true,
      );
      return result;
    },
  };
}

export function readStagedFile(root: string, rel: string): string | undefined {
  const clean = rel.replace(/\\/g, "/");
  if (!clean || clean.startsWith("/") || clean.split("/").includes(".."))
    throw Error("Invalid staged file path");
  const out = spawnSync(
    "git",
    [
      "-c",
      "core.fsmonitor=false",
      "-c",
      "core.hooksPath=/dev/null",
      "show",
      ":" + clean,
    ],
    {
      cwd: root,
      encoding: "utf8",
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        GIT_OPTIONAL_LOCKS: "0",
        GIT_NO_LAZY_FETCH: "1",
        GIT_TERMINAL_PROMPT: "0",
        ...(process.env.GIT_INDEX_FILE
          ? { GIT_INDEX_FILE: process.env.GIT_INDEX_FILE }
          : {}),
      },
      timeout: GIT_TIMEOUT,
      maxBuffer: 1024 * MB,
    },
  );
  if (out.status !== 0) return undefined;
  return out.stdout;
}

export function listStagedFiles(root: string, prefix: string): string[] {
  const clean = prefix.replace(/\\/g, "/");
  if (!clean || clean.startsWith("/") || clean.split("/").includes(".."))
    throw Error("Invalid staged prefix path");
  const out = spawnSync(
    "git",
    [
      "-c",
      "core.fsmonitor=false",
      "-c",
      "core.hooksPath=/dev/null",
      "ls-files",
      "-z",
      "--cached",
      "--",
      clean,
    ],
    {
      cwd: root,
      encoding: "utf8",
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        GIT_OPTIONAL_LOCKS: "0",
        GIT_NO_LAZY_FETCH: "1",
        GIT_TERMINAL_PROMPT: "0",
        ...(process.env.GIT_INDEX_FILE
          ? { GIT_INDEX_FILE: process.env.GIT_INDEX_FILE }
          : {}),
      },
      timeout: GIT_TIMEOUT,
      maxBuffer: 1024 * MB,
    },
  );
  if (out.status !== 0) return [];
  return out.stdout.split("\0").filter(Boolean).sort();
}

export function reviewed(root: string) {
  const target = path.join(root, meta, "map.json");
  if (!stat(target)) return;
  const data = JSON.parse(read(target));
  if (!Array.isArray(data)) throw Error("Expected a reviewed map array");
  return data;
}
