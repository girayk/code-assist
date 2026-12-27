import { isBuiltin } from "node:module";
import path from "node:path";
import ts from "typescript";
import { Files } from "./language";
import { Pack } from "./pack";
import { Report, sourceFile } from "./model";
import { consumers, owner } from "./packages";
import { declarations } from "./engine-releases";

// The budget stops a runaway check. The work of a normal one grows with the
// source, so a large package gets more steps.
const defaultBudget = (files: Files, paths: readonly string[]) =>
  Math.max(
    5_000_000,
    2 *
      paths.reduce((n, f) => n + (sourceFile(f) ? files[f].length : 0), 0),
  );

// Read access that remembers the files outside a package.
function recorded(files: Files, inside: (file: string) => boolean) {
  const used = new Set<string>();
  const note = (file: string | symbol) => {
    if (typeof file === "string" && !installedFile(file) && !inside(file))
      used.add(file);
  };
  return {
    used,
    view: new Proxy(files, {
      get(target, file) {
        note(file);
        return Reflect.get(target, file);
      },
      getOwnPropertyDescriptor(target, file) {
        note(file);
        return Reflect.getOwnPropertyDescriptor(target, file);
      },
    }),
  };
}
const installedFile = (file: string) => /(^|\/)node_modules\//.test(file);

// Whether a package of this repository can load a file of the consumer. If it
// cannot, it knows as little about the consumer as an installed package.
function canLoad(
  files: Files,
  roots: readonly string[],
  manifests: ReturnType<typeof consumers>,
  name: string,
  consumer: string,
  seen = new Set<string>(),
): boolean {
  if (seen.has(name)) return false;
  seen.add(name);
  const named = roots.filter((r) => manifests.get(r)!.name === name);
  if (named.length !== 1 || named[0] === consumer) return true;
  const [root] = named;
  const known = new Set(
    [root, ""].flatMap((r) => Object.keys(declarations(manifests.get(r) ?? {}))),
  );
  const names = new Set([...manifests.values()].map((m) => m.name));
  const own = Object.keys(files).filter(
    (f) => sourceFile(f) && !installedFile(f) && owner(roots, f) === root,
  );
  return (
    !own.length ||
    own.some((file) => {
      // An import of a computed path can load any file.
      if (/\b(import|require)\s*\(\s*(?!(["'])[^"'\n]*\2\s*[,)])/.test(files[file]))
        return true;
      return ts
        .preProcessFile(files[file], true, true)
        .importedFiles.some(({ fileName: spec }) => {
          if (/^\.\.?(\/|$)/.test(spec))
            return (
              owner(roots, path.posix.join(path.posix.dirname(file), spec)) !==
              root
            );
          const dep = spec.split("/", spec.startsWith("@") ? 2 : 1).join("/");
          if (dep === name || isBuiltin(spec)) return false;
          return (
            !known.has(dep) ||
            (names.has(dep) &&
              canLoad(files, roots, manifests, dep, consumer, seen))
          );
        });
    })
  );
}

// A report of the same packs and settings from before the files in "changed"
// were added, edited or removed.
export type Prior = { report: Report; changed: readonly string[] };
// A package keeps its rows when none of these files belongs to it or was read
// for it.
function unaffected(
  files: Files,
  roots: readonly string[],
  manifests: ReturnType<typeof consumers>,
  packs: readonly Pack[],
  prior: Prior | undefined,
) {
  // Manifests, locks, settings and documents can matter to every package.
  const documents = new Set(
    packs.flatMap((p) => p.generated?.map((g) => g.output?.document) ?? []),
  );
  if (
    !prior?.changed.every(
      (f) =>
        sourceFile(f) &&
        !installedFile(f) &&
        !documents.has(path.posix.basename(f)),
    )
  )
    return new Set<string>();
  const owners = new Set(prior.changed.map((f) => owner(roots, f)));
  return new Set(
    (prior.report.inputs ?? [])
      .filter(
        (x) =>
          !owners.has(x.consumer) &&
          !prior.changed.some((f) => x.files.includes(f)) &&
          Object.entries(x.packages ?? {}).every(
            ([name, answer]) =>
              canLoad(files, roots, manifests, name, x.consumer) === answer,
          ),
      )
      .map((x) => x.consumer),
  );
}

export { defaultBudget, recorded, installedFile, canLoad, unaffected };
