import { spawnSync } from "node:child_process";
import { meta, MB } from "./workspace-paths";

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

export { git, unignored };
