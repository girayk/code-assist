import path from "node:path";
import { evaluateCandidates } from "./coverage";
import { commandModes, type Project } from "./manifest";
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
type Parameter = {
  index: number;
  name: string;
  optional: boolean;
  rest: boolean;
};
type Names = Map<string, Map<string, Place>>;
function constraints(
  c: Context,
  lang: Language,
  tree: FileMap["trees"][number],
  site: Place,
  segments: string[],
  params: Parameter[],
  nodes: Names,
  candidates: (() => void)[],
) {
  const checks = tree.constraints!;
  const firstIndex = new Map<string, number>();
  const shape = segments.map((s) => "literal:" + s);
  for (const { index, name, rest, optional } of params) {
    lang.tick();
    const subject = JSON.stringify([site.file, index, name]);
    const key = JSON.stringify(["parameter", subject]);
    c.plan.expect(key, [checks.terminal, checks.unique]);
    const scoped = c.candidate(key);
    if (!firstIndex.has(name)) firstIndex.set(name, index);
    candidates.push(() => {
      scoped.check(
        checks.terminal,
        subject,
        site,
        rest && index < segments.length - 1,
        "Non-terminal catch-all " + name,
      );
      scoped.check(
        checks.unique,
        subject,
        site,
        firstIndex.get(name) !== index,
        "Repeated route parameter " + name,
      );
    });
    shape[index] = optional ? "optional" : rest ? "rest" : "one";
    const node = JSON.stringify(shape.slice(0, index + 1));
    const known = nodes.get(node) ?? new Map<string, Place>();
    if (!known.has(name)) known.set(name, site);
    nodes.set(node, known);
  }
}
function planConsistentNames(
  c: Context,
  lang: Language,
  rule: NonNullable<FileMap["trees"][number]["constraints"]>["consistent"],
  nodes: Names,
) {
  return Array.from(nodes, ([node, names]) => {
    const candidate = JSON.stringify(["parameter names", node]);
    c.plan.expect(candidate, [rule]);
    const scoped = c.candidate(candidate);
    return () => {
      const earlier: [string, Place][] = [];
      for (const [name, site] of names) {
        for (const [other, otherSite] of earlier) {
          lang.tick();
          const subject = JSON.stringify([node, ...[other, name].sort()]);
          const message = "Different parameter names " + name + " and " + other;
          if (earlier.length === 1)
            scoped.check(rule, subject, site, true, message, [otherSite]);
          else scoped.finding(rule, subject, site, message, [otherSite]);
        }
        earlier.push([name, site]);
      }
      if (earlier.length === 1)
        scoped.check(rule, node, earlier[0][1], false, "");
    };
  });
}
function segmentFacts(
  parts: string[],
  tree: FileMap["trees"][number],
  parsed: Parameter[],
): Facts {
  const groups: string[] = [],
    slots: string[] = [],
    params: string[] = [],
    matchers: string[] = [],
    markers: string[] = [],
    visible: string[] = [];
  for (const [index, part] of parts.entries()) {
    if (tree.slot && part.startsWith(tree.slot)) {
      slots.push(part);
      continue;
    }
    const marker = tree.markers?.find((x) => part.startsWith(x));
    if (marker) markers.push(marker);
    if (
      !marker &&
      tree.group &&
      part.startsWith(tree.group[0]) &&
      part.endsWith(tree.group[1])
    ) {
      groups.push(part);
      continue;
    }
    visible.push(part);
    if (!tree.params) continue;
    const [left, right] = tree.params;
    let atom = part.slice(marker?.length ?? 0);
    if (!atom.startsWith(left) || !atom.endsWith(right)) continue;
    atom = atom.slice(left.length, -right.length);
    const optional = atom.startsWith(left) && atom.endsWith(right);
    if (optional) atom = atom.slice(left.length, -right.length);
    const catchAll = !!tree.catchAll && atom.startsWith(tree.catchAll);
    if (catchAll) atom = atom.slice(tree.catchAll!.length);
    if (tree.matcher && atom.includes(tree.matcher)) {
      const [name, matcher] = atom.split(tree.matcher);
      atom = name;
      matchers.push([index, name, matcher].join(":"));
    }
    if (
      atom &&
      !atom.includes(left) &&
      !atom.includes(right) &&
      (!optional || catchAll)
    )
      parsed.push({ index, name: atom, optional, rest: catchAll });
    params.push(
      [
        index,
        atom,
        optional ? "optional" : "required",
        catchAll ? "rest" : "one",
      ].join(":"),
    );
  }
  return {
    groups,
    slots,
    params,
    markers,
    ...(tree.matcher ? { matchers } : {}),
    physical: parts,
    pattern: markers.length ? "unresolved" : "/" + visible.join("/"),
  };
}

// Record literal guard syntax only. Never query the environment or
// attribute an import inside a nested callback to the enclosing hook.
function hookBranches(
  lang: Language,
  body: ts.Node,
  guard: NonNullable<NonNullable<FileMap["hooks"]>[number]["guard"]>,
) {
  const branches: string[] = [];
  let dynamicImports = 0;
  function visit(n: ts.Node) {
    lang.tick();
    if (ts.isFunctionLike(n)) return;
    if (
      ts.isCallExpression(n) &&
      n.expression.kind === ts.SyntaxKind.ImportKeyword
    )
      dynamicImports++;
    if (ts.isIfStatement(n)) {
      const expr = unbox(n.expression);
      if (
        ts.isBinaryExpression(expr) &&
        expr.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken &&
        ts.isStringLiteralLike(expr.right) &&
        guard.values.includes(expr.right.text)
      ) {
        let obj = unbox(expr.left);
        const keys: string[] = [];
        while (ts.isPropertyAccessExpression(obj)) {
          keys.unshift(obj.name.text);
          obj = unbox(obj.expression);
        }
        if (
          ts.isIdentifier(obj) &&
          !lang.checker.getSymbolAtLocation(obj) &&
          !lang.globalWrites.has(obj.text) &&
          JSON.stringify([obj.text, ...keys]) === JSON.stringify(guard.path)
        )
          branches.push(expr.right.text);
      }
    }
    ts.forEachChild(n, visit);
  }
  visit(body);
  return { branches, dynamicImports };
}

// A direct, immutable literal can prove a non-callable hook. An unresolved
// expression may still evaluate to a function or an absent hook.
function invalidHook(lang: Language, decl: ts.Declaration | undefined) {
  if (callable(lang, decl)) return false;
  if (
    !decl ||
    !ts.isVariableDeclaration(decl) ||
    !ts.isIdentifier(decl.name) ||
    !decl.initializer ||
    !(decl.parent.flags & ts.NodeFlags.Const) ||
    lang.modified(decl)
  )
    return;
  const init = unbox(decl.initializer);
  if (ts.isStringLiteralLike(init)) return !!init.text;
  if (ts.isNumericLiteral(init)) return !!Number(init.text);
  if (
    init.kind === ts.SyntaxKind.FalseKeyword ||
    init.kind === ts.SyntaxKind.NullKeyword
  )
    return false;
  if (
    init.kind === ts.SyntaxKind.TrueKeyword ||
    ts.isArrayLiteralExpression(init) ||
    ts.isObjectLiteralExpression(init)
  )
    return true;
}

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

type Branch = { site: Place; role: string; parts: string[] };
function planBranches(
  c: Context,
  lang: Language,
  tree: FileMap["trees"][number],
  index: number,
  entries: Branch[],
  project: Project,
  candidates: (() => void)[],
) {
  const spec = tree.branches!;
  const literal = (x: string) => /^[a-zA-Z0-9_-]+$/.test(x);
  const group = (x: string) =>
    tree.group && x.startsWith(tree.group[0]) && x.endsWith(tree.group[1]);
  const layouts = new Map<string, Place>();
  const pages = new Map<string, Map<string, Place>>();
  const slotSegment = (x: string) => literal(x) || group(x);
  const pageSegment = (x: string) =>
    /^\.?[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)*$/.test(x) || group(x);
  const visible = (parts: string[]) => parts.filter((x) => !group(x)).join("/");
  function child(parent: string, parts: string[], site: Place) {
    const name = visible(parts);
    if (!name) return;
    if (!pages.has(parent)) pages.set(parent, new Map());
    pages.get(parent)!.set(name, site);
  }
  // A folder that is only a parameter. The name must be equal to be one path.
  const segment = (x: string) => {
    if (pageSegment(x)) return "literal";
    if (!tree.params) return;
    const [left, right] = tree.params;
    let name = x;
    for (let i = 0; i < 2 && name.startsWith(left) && name.endsWith(right); i++)
      name = name.slice(left.length, -right.length);
    if (tree.catchAll && name.startsWith(tree.catchAll))
      return literal(name.slice(tree.catchAll.length)) ? "rest" : undefined;
    return literal(name) && left + name + right === x ? "one" : undefined;
  };
  const { builds } = spec;
  const modes =
    builds && commandModes(project.scripts, builds.tokens, builds.flags);
  type Conflict = "nested" | "rest" | "names" | "restNames" | "optional";
  const fails = (conflict: Conflict) =>
    !!builds?.failures.some(
      (x) =>
        x.conflict === conflict &&
        x.version === project.release &&
        modes!.has(x.mode),
    );
  // Next to each other, `[id]` and `[slug]` can also be one path.
  const anyName = fails("names");
  const anyRest = fails("restNames");
  const sameRest = fails("rest");
  // The path without the names of its parameters.
  const unnamed = (parts: string[]) =>
    parts.map((x) => {
      const kind = segment(x);
      if (kind !== "one" && kind !== "rest") return x;
      const [left, right] = tree.params!;
      const outer = x.startsWith(left + left) ? [left + left, right + right] : [left, right];
      return outer.join(kind === "rest" ? tree.catchAll! : "");
    });
  const urls = new Map<string, Branch[]>();
  const singles: typeof urls = new Map();
  const rests: typeof urls = new Map();
  const slots = new Map<
    string,
    {
      parent: string;
      page?: Place;
      fallback?: Place;
      covered: Set<string>;
      opaque: boolean;
    }
  >();
  for (const entry of entries) {
    lang.tick();
    const { site, role, parts } = entry;
    const slot = tree.slot
      ? parts.findIndex((x) => x.startsWith(tree.slot!))
      : -1;
    if (slot !== -1) {
      const name = parts[slot].slice(tree.slot!.length);
      if (
        !literal(name) ||
        name === spec.reserved ||
        !parts.slice(0, slot).every(slotSegment)
      )
        continue;
      const parent = parts.slice(0, slot).join("/"),
        key = parts.slice(0, slot + 1).join("/");
      if (!slots.has(key))
        slots.set(key, { parent, opaque: false, covered: new Set() });
      const s = slots.get(key)!;
      const rest = parts.slice(slot + 1);
      if (role === spec.fallback) {
        if (!rest.length) s.fallback = site;
        else s.opaque = true;
      }
      if (role !== spec.page) continue;
      if (!rest.length) s.page = site;
      else if (rest.every(slotSegment)) {
        const route = visible(rest);
        s.covered.add(route);
        child(parent, rest, site);
      } else s.opaque = true;
      continue;
    }
    const physical = parts.join("/");
    if (role === spec.layout) layouts.set(physical, site);
    if (role !== spec.page) continue;
    const kinds = new Set(parts.map(segment));
    if (kinds.has(undefined)) continue;
    const routes = kinds.has("rest") ? rests : kinds.has("one") ? singles : urls;
    const url =
      "/" +
      visible(
        (routes === singles && anyName) || (routes === rests && anyRest)
          ? unnamed(parts)
          : parts,
      );
    const occurrences = routes.get(url) ?? [];
    occurrences.push(entry);
    routes.set(url, occurrences);
  }
  // A page in a group below another page of the same path is no second branch:
  // the page of the outer folder answers.
  const nested = (a: Branch, b: Branch) => {
    lang.tick();
    const [outer, inner] =
      a.parts.length <= b.parts.length ? [a.parts, b.parts] : [b.parts, a.parts];
    return outer.every((part, i) => part === inner[i]);
  };
  const nestedFails = fails("nested");
  // A parameter page alone has no neighbor to compare.
  const shared = [
    ...singles,
    ...(sameRest || anyRest ? rests : []),
  ].filter(([, occurrences]) => occurrences.length > 1);
  for (const [url, occurrences] of [...urls, ...shared]) {
    const key = JSON.stringify(["public route", index, url]);
    c.plan.expect(key, [spec.groupRule]);
    const scoped = c.candidate(key);
    const conflict = (a: Branch, b: Branch) =>
      rests.has(url) && visible(a.parts) !== visible(b.parts)
        ? anyRest
        : (nestedFails && urls.has(url)) ||
          (!nested(a, b) && (!rests.has(url) || sameRest));
    candidates.push(() => {
      const seen: Branch[] = [];
      let violation = false;
      for (const entry of occurrences) {
        lang.tick();
        const other = seen.find((x) => conflict(x, entry));
        seen.push(entry);
        if (!other) continue;
        const message = "Multiple pages publish " + url;
        if (violation)
          scoped.finding(spec.groupRule, url, entry.site, message, [
            other.site,
          ]);
        else
          scoped.check(spec.groupRule, url, entry.site, true, message, [
            other.site,
          ]);
        violation = true;
      }
      if (!violation)
        scoped.check(spec.groupRule, url, occurrences.at(-1)!.site, false, "");
    });
  }
  // `[[...rest]]` also answers the path of its parent folder.
  if (fails("optional")) {
    const optional = tree.params![0] + tree.params![0] + tree.catchAll;
    const pages = new Map<string, Branch>();
    const all = [urls, singles, rests].flatMap((x) => [...x.values()].flat());
    for (const entry of all) {
      const url = visible(unnamed(entry.parts));
      if (!pages.has(url)) pages.set(url, entry);
    }
    for (const entry of all) {
      lang.tick();
      const parts = entry.parts.filter((x) => !group(x));
      if (!parts.at(-1)?.startsWith(optional)) continue;
      const url = "/" + parts.slice(0, -1).join("/");
      const key = JSON.stringify(["optional route", index, entry.site.file]);
      c.plan.expect(key, [spec.groupRule]);
      const other = pages.get(visible(unnamed(parts.slice(0, -1))));
      candidates.push(() =>
        c
          .candidate(key)
          .check(
            spec.groupRule,
            entry.site.file,
            entry.site,
            !!other,
            "An optional catch-all and another page publish " + url,
            other ? [other.site] : [],
          ),
      );
    }
  }
  // The layout belongs to the physical branch. Compare the full relative
  // page paths below it, omitting groups only from the public path.
  const parents = new Set([...slots.values()].map((s) => s.parent));
  for (const occurrences of urls.values()) {
    const first = occurrences[0].parts.join("/");
    const { parts, site } = occurrences.findLast(
      (entry) => entry.parts.join("/") === first,
    )!;
    if (!parts.every(slotSegment)) continue;
    let parent = "";
    for (let i = 0; i < parts.length; i++) {
      lang.tick();
      if (parents.has(parent)) child(parent, parts.slice(i), site);
      parent = parent ? parent + "/" + parts[i] : parts[i];
    }
  }
  for (const [key, s] of slots) {
    lang.tick();
    if (!s.page) continue;
    const page = s.page;
    const id = JSON.stringify(["named slot", index, key]);
    c.plan.expect(id, [spec.slotRule]);
    const scoped = c.partition(key).candidate(id);
    candidates.push(() => {
      const layout = layouts.get(s.parent);
      let witness: Place | undefined;
      if (layout && !s.opaque)
        for (const [name, site] of pages.get(s.parent) ?? []) {
          lang.tick();
          if (!s.covered.has(name)) {
            witness = site;
            break;
          }
        }
      const related = [layout, witness, s.fallback].filter(
        (x): x is Place => !!x,
      );
      c.observe(
        page,
        "slotFallback",
        key,
        s.fallback
          ? "present"
          : witness
            ? "missing"
            : s.opaque
              ? "unknown"
              : "unproven",
        undefined,
        related,
      );
      if (s.opaque && !s.fallback)
        scoped.gap("Unresolved named slot alternatives", page, [
          spec.slotRule.id,
        ]);
      scoped.check(
        spec.slotRule,
        key,
        page,
        !!witness && !s.fallback,
        "Named slot has no fallback for a sibling page",
        related,
      );
    });
  }
}
