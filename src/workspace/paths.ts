import fs from "node:fs";
import path from "node:path";
import { sourceFile } from "../model";

const meta = ".code-assist";
const MB = 1024 * 1024;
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

export {
  meta,
  MB,
  FILE_LIMIT,
  eligible,
  input,
  stat,
  read,
  plain,
  type Extensions,
  inScope,
};
