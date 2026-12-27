import path from "node:path";
import ignore from "ignore";
import type { Files } from "./language";
import { largeText, longLines, sourceFile } from "./model";
import { consumers, leaveOut, owner, unchecked } from "./packages";
import { MB, FILE_LIMIT } from "./workspace-paths";

// The source that one run analyzes. It takes about a second and 40 MB of memory
// per MB, and a hook has only a few minutes.
const SOURCE_LIMIT = 96 * MB;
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

export { type Limits, addSource };
