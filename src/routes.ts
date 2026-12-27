import path from "node:path";
import { evaluateCandidates } from "./coverage";
import { type Project } from "./manifest";
import ts from "typescript";
import { Language, Place, place, virtual } from "./language";
import { Context, Facts } from "./model";
import { FileMap } from "./pack";
import { prologue } from "./sites";
import { boundaries, inspectGraph, serverModules } from "./modules";
import { runtimeExports } from "./exports";
import { Fields, Failure, unbox } from "./language";
import {
  checkServerModules,
  ending,
  planView,
  serverComponents,
} from "./views";
import { callable, planFlows } from "./flows";
import {
  type Parameter,
  type Names,
  constraints,
  planConsistentNames,
  segmentFacts,
} from "./routes-parameters";
import { hookBranches, invalidHook } from "./routes-hooks";
import { type Branch, planBranches } from "./routes-branches";

export function declareFileChecks(c: Context, mapping: FileMap) {
  const views = mapping.views;
  c.plan.declare([
    ...mapping.trees.flatMap(({ branches, constraints, traversal }) => [
      ...(branches ? [branches.groupRule, branches.slotRule] : []),
      ...(constraints
        ? [constraints.terminal, constraints.unique, constraints.consistent]
        : []),
      ...(traversal ? [traversal.rule] : []),
    ]),
    ...(mapping.entryContracts ?? []).map((spec) => spec.rule),
    ...(mapping.checks ?? []).map((spec) => spec.rule),
    ...(mapping.flows ?? []).map((spec) => spec.rule),
    ...[
      views?.document,
      views?.markup,
      views?.placement,
      views?.excludeCall,
      views?.conflict,
    ].flatMap((spec) => (spec ? [spec.rule] : [])),
  ]);
}

type Entry = { file: string; parts: string[]; stem: string; role: string };
// A layout or an error file without a page at or below its folder is not part
// of any route. It can be a helper that only has the same name. The files of
// the root also serve the pages that the framework adds.
function supporting(
  entries: Entry[],
  tree: FileMap["trees"][number],
  release: string,
) {
  const spec = tree.support;
  if (!spec) return entries;
  const used = new Set<string>();
  for (const { role, parts } of entries)
    if (role === spec.page)
      for (let i = parts.length; i >= 0; i--)
        used.add(parts.slice(0, i).join("/"));
  const root = !spec.rootNeedsPage?.includes(release) || used.has("");
  return entries.filter(({ role, parts, stem }) => {
    if (!spec.roles.includes(role)) return true;
    if (!parts.length) return root;
    if (spec.rootStems?.includes(stem)) return false;
    // The fallback of a slot stands in for a page next to the slot.
    const beside =
      role === tree.branches?.fallback &&
      !!tree.slot &&
      parts[parts.length - 1].startsWith(tree.slot);
    const dir = beside ? parts.slice(0, -1) : parts;
    return used.has(dir.join("/"));
  });
}

function numberedRole(tree: FileMap["trees"][number], stem: string) {
  const name = stem.replace(/\d$/, "");
  const role = Object.hasOwn(tree.roles, name) ? tree.roles[name] : undefined;
  return role && tree.numbered?.includes(role) ? role : undefined;
}

export function mapFiles(
  c: Context,
  lang: Language,
  paths: string[],
  mapping: FileMap,
  defaults: string[],
  project: Project,
  settings?: Fields,
  config?: Place,
) {
  // Where a setting is hidden: its value, or what builds the configuration.
  const setting = (field: string) => {
    const value = settings?.expressions.get(field);
    return value ? place(value) : (project.unread ?? config);
  };
  const seeds = new Set<ts.SourceFile>();
  const serverSeeds = new Map<ts.SourceFile, ts.Declaration | undefined>();
  const running = new Set<ts.FunctionLikeDeclaration>();
  // Files whose view check covers the same rule.
  const viewed = new Set<ts.SourceFile>();
  const localFiles = new Set(paths);
  const candidates: (() => void)[] = [];
  for (const [index, tree] of mapping.trees.entries()) {
    const domain = "entry paths " + (index + 1);
    c.plan.domain(domain, paths);
    const prefix = tree.roots
      .map((r) => path.posix.join(c.consumer, r))
      .map((r) => (r === "." ? "" : r + "/"))
      .find((r) => paths.some((f) => f.startsWith(r)));
    const extensions = tree.extensions ?? defaults;
    const branches: Branch[] = [];
    const names: Names = new Map();
    let entries: Entry[] = [];
    for (const file of paths) {
      c.plan.scanned(domain, file);
      lang.tick();
      if (prefix === undefined || !file.startsWith(prefix)) continue;
      const parts = file.slice(prefix.length).split("/");
      const basename = parts.pop()!;
      if (
        (tree.rootOnly && parts.length) ||
        (tree.hidden && parts.some((s) => s.startsWith(tree.hidden!)))
      )
        continue;
      const ext = extensions.find((x) => basename.endsWith("." + x));
      if (!ext) continue;
      const stem = basename.slice(0, -ext.length - 1);
      const role =
        tree.subtrees && parts.length && Object.hasOwn(tree.subtrees, parts[0])
          ? tree.subtrees[parts[0]]
          : Object.hasOwn(tree.roles, stem)
            ? tree.roles[stem]
            : (numberedRole(tree, stem) ?? tree.fallback);
      if (role) entries.push({ file, parts, stem, role });
    }
    entries = supporting(entries, tree, project.release);
    const exportsDomain = "entry exports " + (index + 1);
    c.plan.domain(
      exportsDomain,
      entries.map((entry) => entry.file),
    );
    if (prefix === undefined) continue;
    for (const { file, parts, stem, role } of entries) {
      c.plan.scanned(exportsDomain, file);
      const sf = lang.program.getSourceFile(virtual(file));
      const exports = sf
        ? runtimeExports(lang, sf)
        : {
            values: new Map<string, Place>(),
            targets: new Map<string, ts.Declaration>(),
            opaque: true,
          };
      const { values, opaque } = exports;
      if (opaque) c.plan.partial(exportsDomain);
      if (sf) {
        if (mapping.graph?.roles.includes(role)) seeds.add(sf);
        const views = mapping.views;
        if (views?.excludeCall?.reach?.roles.includes(role))
          serverSeeds.set(sf, exports.targets.get(views.name));
        if (views?.roles.includes(role) && views.serverRoles.includes(role))
          viewed.add(sf);
        boundaries(c.partition(file), sf, role, exports, mapping.boundaries);
      }
      const site = { file, line: 1 };
      project.entries.push({ site, role });
      if (tree.branches) branches.push({ site, role, parts });
      for (const hook of mapping.hooks ?? [])
        if (hook.role === role)
          for (const name of hook.names) {
            const fn = callable(lang, exports.targets.get(name));
            c.observe(
              site,
              "entryHook",
              name,
              fn
                ? "callable"
                : values.has(name) || opaque
                  ? "unknown"
                  : "absent",
              role,
              fn ? [place(fn)] : [],
              fn?.body && hook.guard
                ? hookBranches(lang, fn.body, hook.guard)
                : undefined,
            );
          }
      const segments =
        tree.fileSegment && tree.fileSegment.index !== stem
          ? [...parts, stem]
          : parts;
      const params: Parameter[] = [];
      const facts: Facts = {
        ...segmentFacts(segments, tree, params),
        root: prefix,
        stem,
        exports: [...values.keys()].sort(),
        complete: !opaque,
        directives: sf
          ? prologue(sf.statements)
              .map((x) => x.text)
              .filter((x) => mapping.directives?.includes(x))
          : [],
      };
      c.observe(
        site,
        "entry",
        role,
        opaque ? "partial" : "observed",
        undefined,
        undefined,
        facts,
      );
      for (const spec of mapping.entryContracts ?? []) {
        if (!spec.roles.includes(role)) continue;
        if (
          spec.beside &&
          !spec.beside.some((dir) =>
            paths.some((x) => x.startsWith(prefix + dir + "/")),
          )
        )
          continue;
        const key = JSON.stringify(["entry contract", index, file, role]);
        c.plan.expect(key, [spec.rule]);
        const scoped = c.partition(file).candidate(key);
        candidates.push(() => {
          if (spec.kind === "component") {
            const siblings = entries.filter(
              (e) => path.posix.dirname(e.file) === path.posix.dirname(file),
            );
            if (!siblings.some((e) => e.role === spec.sibling)) {
              scoped.inapplicable(spec.rule, site);
              return;
            }
            const decl = exports.targets.get(spec.name);
            const expr =
              decl && ts.isExportAssignment(decl) && decl.getSourceFile() === sf
                ? unbox(decl.expression)
                : undefined;
            // A numeric default cannot be a React component. Wrappers and dynamic exports stay open.
            const invalid =
              expr && ts.isNumericLiteral(expr) && Number(expr.text) !== 0;
            const unknown =
              opaque ||
              siblings.filter((e) => e.role === role).length !== 1 ||
              (!invalid && !callable(lang, decl));
            if (unknown)
              scoped.gap("Unresolved component export", site, [spec.rule.id]);
            scoped.check(
              spec.rule,
              file,
              values.get(spec.name) ?? site,
              !unknown && !!invalid,
              role + " requires a component default export",
            );
            return;
          }
          if (spec.kind === "optionalCallable") {
            // The first existing router directory chooses the convention root.
            const active = spec.roots
              .map((dir) => path.posix.join(c.consumer, dir))
              .find((dir) => paths.some((x) => x.startsWith(dir + "/")));
            const output = settings?.read(spec.skipWhen.field);
            if (
              !active ||
              path.posix.dirname(active) !== path.posix.dirname(file) ||
              output === spec.skipWhen.equals ||
              (!opaque && !values.has(spec.name))
            ) {
              scoped.inapplicable(spec.rule, site);
              return;
            }
            const decl = exports.targets.get(spec.name);
            const uncertain =
              opaque ||
              values.has("default") ||
              output instanceof Failure ||
              settings?.read(spec.override) != null ||
              entries.some((e) => e.role === role && e.file !== file) ||
              decl?.getSourceFile() !== sf;
            const invalid = uncertain ? undefined : invalidHook(lang, decl);
            if (invalid === undefined)
              scoped.gap(
                output instanceof Failure
                  ? "Unresolved configuration field " + spec.skipWhen.field
                  : "Unresolved optional hook " + spec.name,
                site,
                [spec.rule.id],
                output instanceof Failure ? setting(spec.skipWhen.field) : site,
              );
            scoped.check(
              spec.rule,
              JSON.stringify([file, role, spec.name]),
              values.get(spec.name) ?? site,
              invalid === true,
              role + " has a non-callable " + spec.name + " export",
            );
            return;
          }
          const mode = spec.when && settings?.read(spec.when.field);
          if (
            spec.when &&
            !(mode instanceof Failure) &&
            mode !== spec.when.equals
          ) {
            scoped.inapplicable(spec.rule, site);
            return;
          }
          const match =
            spec.kind === "excludeRole"
              ? undefined
              : spec.names.find((name) => values.has(name));
          const unknown =
            mode instanceof Failure ||
            (spec.kind !== "excludeRole" && !match && opaque);
          const invalid =
            spec.kind === "excludeRole" ||
            (spec.kind === "forbid" ? !!match : !match);
          if (unknown)
            scoped.gap(
              mode instanceof Failure
                ? "Unresolved configuration field " + spec.when!.field
                : "Unresolved file contract",
              site,
              [spec.rule.id],
              mode instanceof Failure ? setting(spec.when!.field) : site,
            );
          scoped.check(
            spec.rule,
            JSON.stringify([file, role]),
            match ? values.get(match)! : site,
            !unknown && invalid,
            spec.kind === "excludeRole"
              ? role + " conflicts with " + spec.when.field
              : role + " export contract for " + spec.names.join(" or "),
            spec.when && config ? [config] : [],
          );
        });
      }
      const traversal = tree.traversal;
      if (traversal?.roles.includes(role)) {
        let depth = 0;
        for (const part of segments) {
          if (tree.slot && part.startsWith(tree.slot)) continue;
          const marker = tree.markers?.find((x) => part.startsWith(x));
          if (marker) {
            if (Object.hasOwn(traversal.levels, marker)) {
              const key = JSON.stringify([
                "entry traversal",
                index,
                file,
                role,
              ]);
              c.plan.expect(key, [traversal.rule]);
              candidates.push(() =>
                c
                  .candidate(key)
                  .check(
                    traversal.rule,
                    file,
                    site,
                    depth < traversal.levels[marker],
                    "Traversal exceeds public route depth",
                  ),
              );
            }
            break;
          }
          if (
            tree.group &&
            part.startsWith(tree.group[0]) &&
            part.endsWith(tree.group[1])
          )
            continue;
          depth++;
        }
      }
      const document = mapping.views?.document;
      const standalone = !!document && document.stem === stem && !parts.length;
      if (mapping.views && (standalone || mapping.views.roles.includes(role))) {
        const spec = mapping.views;
        const root =
          spec.roots.includes(role) &&
          !parts.some((_, i) =>
            Object.entries(tree.roles).some(
              ([stem, r]) =>
                spec.roots.includes(r) &&
                extensions.some((ext) =>
                  localFiles.has(
                    prefix + [...parts.slice(0, i), stem + "." + ext].join("/"),
                  ),
                ),
            ),
          );
        candidates.push(
          planView(
            c,
            lang,
            site,
            sf,
            index,
            exports.targets.get(spec.name),
            values.has(spec.name),
            opaque,
            spec,
            role,
            root,
            standalone,
            running,
          ),
        );
      }
      if (mapping.flows)
        candidates.push(
          ...planFlows(
            c,
            lang,
            file,
            index,
            sf,
            localFiles,
            role,
            exports,
            params.length > 0,
            mapping.flows,
            settings,
          ),
        );
      for (const rule of mapping.defaults ?? []) {
        if (
          !sf ||
          opaque ||
          !rule.roles.includes(role) ||
          !values.has("default") ||
          prologue(sf.statements).some((x) => rule.exclude.includes(x.text))
        )
          continue;
        const declaration = sf.statements.find(
          (st) =>
            ts.isFunctionDeclaration(st) &&
            st.body &&
            st.modifiers?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword),
        );
        if (declaration)
          c.observe(
            place(declaration),
            "feature",
            rule.feature,
            "default",
            role,
            undefined,
            { root: prefix },
          );
      }
      if (tree.constraints?.roles.includes(role))
        constraints(c, lang, tree, site, segments, params, names, candidates);
      for (const check of mapping.checks ?? []) {
        if (!check.roles.includes(role)) continue;
        const key = JSON.stringify(["export relation", index, file, role]);
        c.plan.expect(key, [check.rule]);
        const scoped = c.candidate(key);
        candidates.push(() => {
          const first = values.get(check.when);
          const excluded = check.excludes && values.get(check.excludes);
          const missing = !!check.requires && !values.has(check.requires);
          const unknown = opaque;
          if (unknown)
            scoped.gap("Unresolved export relation " + check.rule.id, site, [
              check.rule.id,
            ]);
          const violation = !!first && !opaque && (!!excluded || missing);
          const message = excluded
            ? check.when + " conflicts with " + check.excludes
            : check.when + " requires " + check.requires;
          scoped.check(
            check.rule,
            JSON.stringify([file, role]),
            first ?? site,
            violation,
            message,
            excluded ? [excluded] : [],
          );
        });
      }
    }
    if (tree.constraints)
      candidates.push(
        ...planConsistentNames(c, lang, tree.constraints.consistent, names),
      );
    if (tree.branches)
      planBranches(c, lang, tree, index, branches, project, candidates);
  }
  const exclude = mapping.views?.excludeCall;
  const stop = exclude?.reach?.stop ?? [];
  const ends = ending(lang, exclude);
  for (const fn of serverComponents(lang, serverSeeds.values(), stop, ends))
    running.add(fn);
  evaluateCandidates(candidates);
  if (exclude?.reach) {
    const files = serverModules(lang, serverSeeds.keys(), localFiles, stop);
    for (const sf of viewed) files.delete(sf);
    checkServerModules(c, lang, files, serverSeeds, running, exclude);
  }
  if (mapping.graph)
    inspectGraph(
      c,
      lang,
      seeds,
      localFiles,
      mapping.graph,
      settings,
      project.release,
    );
}
