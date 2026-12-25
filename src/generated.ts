import path from "node:path";
import type { Pack } from "./pack";

export type Generated = {
  origin: string;
  factories: ReadonlySet<string>;
  // Module paths without an extension.
  modules: ReadonlySet<string>;
};
const withoutExtension = (file: string) =>
  file.replace(/\.([cm]?[jt]s|[jt]sx)$/, "").replace(/(^|\/)index$/, "");

// Classes that active packages generate into the project. The files can be
// ignored by Git, so the setting that names the folder is evidence too.
export function generatedClasses(
  files: Record<string, string>,
  packs: Iterable<Pack>,
): Generated[] {
  return [...packs].flatMap((p) =>
    (p.generated ?? []).map(({ name, factory, output }) => {
      const modules = new Set<string>();
      for (const [file, text] of Object.entries(output ? files : {})) {
        if (path.posix.basename(file) !== output!.document) continue;
        const setting = new RegExp(
          "^[ \\t]*" + output!.field + '[ \\t]*=[ \\t]*"([^"\\n]+)"',
          "gm",
        );
        for (const [, folder] of text.matchAll(setting))
          for (const item of output!.modules) {
            const target = path.posix.join(
              path.posix.dirname(file),
              folder,
              item,
            );
            if (!path.posix.isAbsolute(folder))
              modules.add(withoutExtension(target));
          }
      }
      return {
        origin: p.dependency + "#" + name,
        factories: new Set(
          [factory.from].flat().map((from) => from + "#" + factory.name),
        ),
        modules,
      };
    }),
  );
}
export const generatedBy = (
  known: readonly Generated[],
  candidates: readonly string[],
  name: string,
) =>
  known.find(
    (g) =>
      g.origin.endsWith("#" + name) &&
      candidates.some((file) => g.modules.has(withoutExtension(file))),
  )?.origin;
