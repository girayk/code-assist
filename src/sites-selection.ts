import ignore from "ignore";
import { satisfies } from "semver";
import { Selector } from "./pack";
import type { Site } from "./sites-collect";

type Selection = {
  selector: Selector;
  origin: string;
  matches: { site: Site; key: string }[];
};

function matchesFileGlobs(file: string, globs: readonly string[]): boolean {
  const clean = file.replace(/\\/g, "/").replace(/^\/+/, "");
  if (!clean) return false;
  return ignore().add([...globs]).ignores(clean);
}

function selectorMatchesContext(
  selector: Selector,
  file: string,
  consumerDeps?: ReadonlySet<string>,
  resolveDepVersion?: (dep: string) => string | undefined,
): boolean {
  if (selector.notIn && matchesFileGlobs(file, selector.notIn)) return false;
  if (selector.when) {
    if (selector.when.files && !matchesFileGlobs(file, selector.when.files)) {
      return false;
    }
    if (selector.when.dependencies && consumerDeps) {
      if (!selector.when.dependencies.every((d) => consumerDeps.has(d))) {
        return false;
      }
    }
    if (selector.when.missingDependencies && consumerDeps) {
      if (selector.when.missingDependencies.some((d) => consumerDeps.has(d))) {
        return false;
      }
    }
    if (selector.when.dependencyRanges) {
      for (const [dep, range] of Object.entries(
        selector.when.dependencyRanges,
      )) {
        const ver = resolveDepVersion?.(dep);
        if (!ver || !satisfies(ver, range, { includePrerelease: true })) {
          return false;
        }
      }
    }
  }
  return true;
}

export { type Selection, selectorMatchesContext };
