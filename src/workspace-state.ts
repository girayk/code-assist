import fs from "node:fs";
import path from "node:path";
import { hash } from "./model";
import { meta, stat, read } from "./workspace-paths";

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
