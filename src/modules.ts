import ts from "typescript";
import { Language, place, relative, Fields, virtual } from "./language";
import { Context } from "./model";
import { FileMap } from "./pack";
import { moduleFile, runtimeExports } from "./exports";
import { evaluateCandidates } from "./coverage";
import { type Exports, marked, shape } from "./modules-exports";
import { imports } from "./modules-imports";
import {
  type Contract,
  inspect,
  type GraphCandidate,
  graphCandidates,
} from "./modules-contracts";

export function boundaries(
  c: Context,
  sf: ts.SourceFile,
  role: string,
  info: Exports,
  checks: FileMap["boundaries"],
) {
  const planned: {
    check: NonNullable<FileMap["boundaries"]>[number];
    name: string;
    key: string;
  }[] = [];
  for (const [index, check] of (checks ?? []).entries()) {
    if (!check.roles.includes(role)) continue;
    const names = check.mode === "requires" ? [check.name] : check.names;
    for (const name of names) {
      const key = JSON.stringify([relative(sf), role, index, name]);
      planned.push({ check, name, key });
      c.plan.expect(key, [check.rule]);
    }
  }
  const candidates = planned.map(({ check, name, key }) => () => {
    const scoped = c.candidate(key);
    const site = info.values.get(name) ?? place(sf);
    const directive = marked(sf, check.directive);
    const affected = check.mode === "requires" ? !directive : directive;
    if (!affected) {
      scoped.inapplicable(check.rule, site);
      return;
    }
    const where = info.values.get(name);
    const target = info.targets.get(name);
    const local = target?.getSourceFile() === sf;
    const resolved = target && shape(target);
    const validBoundary =
      target && marked(target.getSourceFile(), check.directive);
    // A wrapper or an intermediate barrel may install a client boundary.
    // Only a direct local function proves the missing directive here.
    const unsure =
      check.mode === "requires"
        ? !validBoundary &&
          (!local || !(resolved === "async" || resolved === "sync"))
        : !where && info.opaque;
    if (unsure)
      scoped.gap("Unresolved boundary export " + name, where ?? place(sf), [
        check.rule.id,
      ]);
    const violation =
      !!where && !unsure && (check.mode === "excludes" || !validBoundary);
    scoped.check(
      check.rule,
      JSON.stringify([relative(sf), role, name]),
      where ?? place(sf),
      violation,
      check.mode === "requires"
        ? role + " requires " + check.directive
        : name + " conflicts with " + check.directive,
      target && !local ? [place(target)] : [],
    );
  });
  evaluateCandidates(candidates);
}
export function inspectGraph(
  c: Context,
  lang: Language,
  seeds: Set<ts.SourceFile>,
  paths: Set<string>,
  graph: NonNullable<FileMap["graph"]>,
  settings: Fields | undefined,
  release: string,
) {
  const queue = new Set(seeds);
  const possible = new Set<ts.SourceFile>();
  const enumerated = new Map<
    ts.SourceFile,
    { info: Exports; checks: Map<Contract, GraphCandidate[]> }
  >();
  const candidates: (() => void)[] = [];
  for (const file of paths) {
    const sf = lang.program.getSourceFile(virtual(file));
    if (!sf) continue;
    const info = runtimeExports(lang, sf);
    const checks = new Map<Contract, GraphCandidate[]>();
    for (const spec of graph.contracts) {
      const found = graphCandidates(lang, sf, spec, info);
      checks.set(spec, found);
      for (const item of found) {
        c.plan.expect(item.key, [spec.rule]);
        candidates.push(() => {
          if (!queue.has(sf)) {
            const scoped = c.candidate(item.key);
            if (possible.has(sf)) {
              scoped.gap("Conditional module reachability", item.site, [
                spec.rule.id,
              ]);
              scoped.check(
                spec.rule,
                item.name ?? item.key,
                item.site,
                false,
                "Unresolved " + spec.directive + " contract",
              );
            } else scoped.inapplicable(spec.rule, item.site);
          }
        });
      }
    }
    enumerated.set(sf, { info, checks });
  }
  for (const sf of queue) {
    lang.tick();
    const data = enumerated.get(sf);
    if (!data) continue;
    const { info, checks } = data;
    for (const spec of graph.contracts)
      inspect(
        c.partition(relative(sf)),
        lang,
        sf,
        spec,
        info,
        settings,
        release,
        checks.get(spec),
      );
    for (const { target, site, dynamic, conditional } of imports(lang, sf)) {
      if (!target || !paths.has(relative(target))) {
        c.gap(
          "Unresolved local module edge",
          site,
          graph.contracts.map((x) => x.rule.id),
        );
        continue;
      }
      c.observe(
        site,
        "import",
        relative(target),
        conditional ? "conditional" : dynamic ? "dynamic" : "static",
        undefined,
        [place(target)],
      );
      if (!conditional) queue.add(target);
      else possible.add(target);
    }
  }
  // Process possible paths only after all definite paths, so a conditional
  // edge can never weaken an independently reached module.
  for (const sf of possible) {
    lang.tick();
    if (queue.has(sf)) continue;
    c.partition(relative(sf)).gap(
      "Conditional module reachability",
      place(sf),
      graph.contracts.map((x) => x.rule.id),
    );
    for (const { target } of imports(lang, sf))
      if (target && paths.has(relative(target))) possible.add(target);
  }
  evaluateCandidates(candidates);
}

// The file that defines an export, through the barrels that pass it on. Nothing
// when a barrel stands for it in a way that does not tell, or has a directive.
function definition(
  lang: Language,
  barrel: ts.SourceFile,
  name: string,
  client: (sf: ts.SourceFile) => boolean,
): ts.SourceFile | undefined {
  let sf: ts.SourceFile | undefined = barrel;
  for (let depth = 0; sf && !client(sf) && depth < 32; depth++) {
    lang.tick();
    const module = lang.checker.getSymbolAtLocation(sf);
    let d: ts.Declaration | undefined =
      module &&
      lang.checker.tryGetMemberInModuleExports(name, module)?.declarations?.[0];
    if (d && ts.isExportSpecifier(d) && !d.parent.parent.moduleSpecifier)
      d =
        lang.checker.getExportSpecifierLocalTargetSymbol(d)?.declarations?.[0];
    if (!d || d.getSourceFile() !== sf) return;
    if (ts.isNamespaceImport(d)) return;
    let from: ts.Expression | undefined;
    if (ts.isImportClause(d)) {
      from = d.parent.moduleSpecifier;
      name = "default";
    } else if (ts.isExportSpecifier(d) || ts.isImportSpecifier(d)) {
      from = ts.isExportSpecifier(d)
        ? d.parent.parent.moduleSpecifier
        : d.parent.parent.parent.moduleSpecifier;
      name = (d.propertyName ?? d.name).text;
    } else return sf;
    sf = from && moduleFile(lang, from);
  }
}
// The local modules that the build puts on the server together with an entry:
// everything it imports, until a module with one of the stop directives. The
// value tells whether the build certainly contains the module.
export function serverModules(
  lang: Language,
  seeds: Iterable<ts.SourceFile>,
  paths: ReadonlySet<string>,
  stop: readonly string[],
): Map<ts.SourceFile, boolean> {
  const client = (sf: ts.SourceFile) => stop.some((x) => marked(sf, x));
  const certain = new Set([...seeds].filter((sf) => !client(sf)));
  const possible = new Set<ts.SourceFile>();
  const local = (sf: ts.SourceFile | undefined): sf is ts.SourceFile =>
    !!sf && paths.has(relative(sf)) && !client(sf);
  for (const sf of certain)
    for (const { target, guarded, names } of imports(lang, sf)) {
      if (!local(target)) continue;
      if (!guarded && !lang.prunable(target)) {
        certain.add(target);
        continue;
      }
      possible.add(target);
      if (guarded) continue;
      for (const name of names ?? []) {
        const file = definition(lang, target, name, client);
        if (local(file)) certain.add(file);
      }
    }
  for (const sf of possible)
    if (!certain.has(sf))
      for (const { target } of imports(lang, sf))
        if (local(target)) possible.add(target);
  return new Map([
    ...[...possible].map((sf) => [sf, false] as const),
    ...[...certain].map((sf) => [sf, true] as const),
  ]);
}
