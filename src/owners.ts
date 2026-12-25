import { evaluateCandidates } from "./coverage";
import type { Project } from "./manifest";
import ts from "typescript";
import path from "node:path";
import {
  Language,
  Fields,
  Value,
  Failure,
  type Place,
  place,
  relative,
  walk,
  settled,
  unbox,
} from "./language";
import { type Cause, Context, type Rule } from "./model";
import { collections } from "./collections";
import { describe } from "./shape";
import { declareFileChecks, mapFiles } from "./routes";
import { Pack, FileMap } from "./pack";

// Project only unconditional top-level assignments to the export or its own
// fields. Keep the original expression when a pack needs to inspect a wrapper.
function configExport(lang: Language, sf: ts.SourceFile, packageType: unknown) {
  let expression: ts.Expression | undefined;
  const handled = new Set<ts.Identifier>();
  const writes = new Map<string, ts.Expression>();
  const exports = sf.statements.filter(ts.isExportAssignment);
  const access = (n: ts.Expression) =>
    ts.isPropertyAccessExpression(n) || ts.isElementAccessExpression(n);
  const field = (
    n: ts.PropertyAccessExpression | ts.ElementAccessExpression,
  ) =>
    ts.isPropertyAccessExpression(n)
      ? n.name.text
      : lang.value(n.argumentExpression);
  for (const st of sf.statements) {
    if (!ts.isExpressionStatement(st)) continue;
    const assign = unbox(st.expression);
    if (
      !ts.isBinaryExpression(assign) ||
      assign.operatorToken.kind !== ts.SyntaxKind.EqualsToken
    )
      continue;
    const left = unbox(assign.left);
    if (!access(left)) continue;
    const receiver = unbox(left.expression);
    // The CommonJS exports binding initially points to module.exports.
    // Replacing module.exports detaches that binding for subsequent writes.
    if (ts.isIdentifier(receiver) && receiver.text === "exports") {
      if (
        !sf.fileName.endsWith(".js") ||
        (packageType !== undefined && packageType !== "commonjs") ||
        ts.isExternalModule(sf)
      )
        return new Failure("Unresolved configuration module format");
      handled.add(receiver);
      const key = field(left);
      if (typeof key !== "string" || key === "__proto__")
        return new Failure("Unresolved CommonJS configuration mutation");
      if (!expression) writes.set(key, unbox(assign.right));
      continue;
    }
    const target = access(receiver) ? receiver : left;
    const module = unbox(target.expression);
    if (
      !ts.isIdentifier(module) ||
      module.text !== "module" ||
      field(target) !== "exports"
    )
      continue;
    handled.add(module);
    if (target === left) {
      expression = unbox(assign.right);
      writes.clear();
    } else {
      const key = field(left);
      if (typeof key !== "string" || key === "__proto__")
        return new Failure("Unresolved CommonJS configuration mutation");
      writes.set(key, unbox(assign.right));
    }
  }
  if (exports.length > 1 || (handled.size && exports.length))
    return new Failure("Ambiguous configuration assignments");
  if (!handled.size) return exports[0]?.expression;

  let escaped = false;
  walk(sf, (n) => {
    lang.tick();
    if (
      ts.isIdentifier(n) &&
      (n.text === "module" || n.text === "exports") &&
      !handled.has(n) &&
      !(
        (ts.isPropertyAccessExpression(n.parent) ||
          ts.isPropertyAssignment(n.parent)) &&
        n.parent.name === n
      )
    )
      escaped = true;
    // Top-level CommonJS `this` aliases the initial exports object.
    if (!expression && n.kind === ts.SyntaxKind.ThisKeyword) escaped = true;
  });
  if (escaped) return new Failure("Unresolved CommonJS configuration mutation");
  if (!writes.size) return expression;
  // Applying assignments to an alias, accessor or custom prototype can run
  // code. Only a plain object with data properties has known write semantics.
  if (
    expression &&
    (!ts.isObjectLiteralExpression(expression) ||
      expression.properties.some(
        (p) => ts.isSetAccessorDeclaration(p) || ts.isGetAccessorDeclaration(p),
      ))
  )
    return new Failure("Unresolved CommonJS configuration mutation");
  const obj = expression ? lang.value(expression) : new Fields();
  if (!(obj instanceof Fields) || obj.opaque)
    return new Failure("Unresolved CommonJS configuration mutation");
  for (const [name, rhs] of writes) {
    obj.set(name, lang.value(rhs));
    obj.expressions.set(name, rhs);
  }
  return obj;
}

function layoutSettings(
  lang: Language,
  expr: ts.Expression,
  spec: NonNullable<FileMap["pluginLayout"]>,
) {
  let config = unbox(expr);
  for (let depth = 0; ts.isIdentifier(config); depth++) {
    const d = lang.declaration(config);
    if (
      depth >= 16 ||
      !d ||
      !ts.isVariableDeclaration(d) ||
      !ts.isIdentifier(d.name) ||
      !d.initializer ||
      !(d.parent.flags & ts.NodeFlags.Const) ||
      lang.modified(d)
    )
      return;
    config = unbox(d.initializer);
  }
  if (
    ts.isCallExpression(config) &&
    !ts.isOptionalChain(config) &&
    lang.origin(config.expression) ===
      spec.wrapper.from + "#" + spec.wrapper.name &&
    config.arguments.length === 1
  )
    config = unbox(config.arguments[0]);
  return lang.value(config);
}

// Accept only a single statically identified plugin in the exported list.
// A second plugin can change the project root or file conventions.
function layoutTrees(
  lang: Language,
  expr: ts.Expression | Fields,
  s: NonNullable<FileMap["pluginLayout"]>,
  trees: FileMap["trees"],
) {
  const matches = (e: ts.Expression, o: typeof s.plugin) =>
    ts.isCallExpression(e) &&
    !ts.isOptionalChain(e) &&
    lang.origin(e.expression) === o.from + "#" + o.name;
  const outer = expr instanceof Fields ? expr : layoutSettings(lang, expr, s);
  if (!(outer instanceof Fields) || outer.opaque || outer.has(s.root)) return;
  const list = outer.expressions.get(s.list);
  if (!list || !ts.isArrayLiteralExpression(list) || list.elements.length !== 1)
    return;
  const plugin = unbox(list.elements[0]);
  if (
    !ts.isCallExpression(plugin) ||
    !matches(plugin, s.plugin) ||
    plugin.arguments.length > 1
  )
    return;
  const opts = plugin.arguments.length
    ? lang.value(plugin.arguments[0])
    : new Fields();
  if (
    !(opts instanceof Fields) ||
    opts.opaque ||
    s.reject.some((k) => opts.has(k))
  )
    return;
  const paths = opts.has(s.paths) ? opts.read(s.paths) : new Fields();
  if (!(paths instanceof Fields) || paths.opaque) return;
  const base = paths.read(s.base) ?? s.baseDefault;
  const dir =
    paths.read(s.folder) ??
    (typeof base === "string" ? base + "/" + s.nested : undefined);
  if (
    typeof dir !== "string" ||
    !dir ||
    dir.includes("\\") ||
    path.posix.isAbsolute(dir) ||
    dir.split("/").includes("..")
  )
    return;
  const roots: [string] = [path.posix.normalize(dir).replace(/\/$/, "")];
  const result: typeof trees = [];
  for (const tree of trees) {
    const ext = tree.extensionSetting && opts.read(tree.extensionSetting);
    if (ext === undefined) {
      result.push({ ...tree, roots });
      continue;
    }
    if (
      !Array.isArray(ext) ||
      !ext.every(
        (v) =>
          typeof v === "string" &&
          v.startsWith(".") &&
          tree.extensions?.includes(v.slice(1)),
      )
    )
      return;
    const [first, ...rest] = ext.map((v) => (v as string).slice(1));
    if (first) result.push({ ...tree, roots, extensions: [first, ...rest] });
  }
  return result;
}

type FieldContract = Extract<
  NonNullable<FileMap["settingContracts"]>[number],
  { field: string }
>;
function checkSetting(
  lang: Language,
  spec: FieldContract,
  value: Value,
  settings: Fields,
): boolean | undefined {
  if (value instanceof Failure) return;
  if ("disjointWith" in spec) {
    const other = settings.read(spec.disjointWith);
    if (other == null) return true;
    if (!Array.isArray(value) || !Array.isArray(other)) return;
    const names = new Set<string>();
    let complete = true;
    for (const item of value) {
      lang.tick();
      if (typeof item === "string") names.add(item);
      else complete = false;
    }
    for (const item of other) {
      lang.tick();
      if (typeof item !== "string") complete = false;
      else if (names.has(item)) return false;
    }
    return complete ? true : undefined;
  }
  if ("truthyEquals" in spec) return !value || value === spec.truthyEquals;
  switch (spec.expect) {
    case "nonBlankString":
      return typeof value === "string" && value.trim().length > 0;
    case "pathPrefix":
      return (
        typeof value === "string" &&
        (!value || (value.startsWith("/") && !value.endsWith("/")))
      );
    case "nonEmptyStringList": {
      if (!Array.isArray(value) || !value.length) return false;
      const sites = lang.sites.get(value);
      let complete = true;
      for (const [index, item] of value.entries()) {
        lang.tick();
        const site = sites?.[index];
        if (item instanceof Failure || (site && ts.isOmittedExpression(site)))
          complete = false;
        else if (typeof item !== "string") return false;
      }
      return complete ? true : undefined;
    }
  }
}

function unwrapConfig(
  lang: Language,
  expr: ts.Expression,
  wrappers: NonNullable<FileMap["configWrappers"]>,
  resolveVersion?: (dep: string) => string | undefined,
) {
  const follow = (node: ts.Expression) => {
    let cur = unbox(node);
    for (let depth = 0; ts.isIdentifier(cur) && depth < 16; depth++) {
      const d = lang.declaration(cur);
      if (
        !d ||
        !ts.isVariableDeclaration(d) ||
        !ts.isIdentifier(d.name) ||
        !d.initializer ||
        !(d.parent.flags & ts.NodeFlags.Const) ||
        lang.modified(d)
      )
        break;
      cur = unbox(d.initializer);
    }
    return cur;
  };
  let current = unbox(expr);
  const modified = new Set<string>();
  const seen = new Set<ts.Node>();
  while (!seen.has(current) && seen.size < 16) {
    seen.add(current);
    const resolved = follow(current);
    if (!ts.isCallExpression(resolved) || ts.isOptionalChain(resolved)) break;
    const match = wrappers.find((w) => {
      if (resolveVersion?.(w.package) !== w.version) return false;
      const target = w.factory.from + "#" + w.factory.name;
      if (w.curried) {
        const inner = follow(resolved.expression);
        return (
          ts.isCallExpression(inner) &&
          !ts.isOptionalChain(inner) &&
          lang.origin(inner.expression) === target
        );
      }
      return lang.origin(resolved.expression) === target;
    });
    if (!match) break;
    const argIndex = match.argument ?? 0;
    if (
      resolved.arguments.length <= argIndex ||
      resolved.arguments.slice(0, argIndex + 1).some(ts.isSpreadElement)
    )
      break;
    for (const key of match.modifies) modified.add(key);
    current = unbox(resolved.arguments[argIndex]);
  }
  return { expr: current, modified };
}

// Findings that rest on default settings must not block an edit. A separate
// subject keeps a later finding on known settings from counting as old.
function assumed(c: Context, note: string, cause: Cause): Context {
  const soft = (rule: Rule) => ({
    ...rule,
    advisory: true as const,
    assumed: true as const,
  });
  const key = (subject: string) => JSON.stringify([subject, "assumed"]);
  return {
    ...c,
    check: (rule, subject, site, violation, message, related) =>
      c.check(
        soft(rule),
        key(subject),
        site,
        violation,
        message + note,
        related,
      ),
    finding: (rule, subject, site, message, related) =>
      c.finding(soft(rule), key(subject), site, message + note, related),
    // A check without a finding is not a pass on known settings.
    candidate: (id) => {
      c.plan.gap(id, cause);
      return assumed(c.candidate(id), note, cause);
    },
    partition: (...args) => assumed(c.partition(...args), note, cause),
  };
}

export function owners(
  c: Context,
  lang: Language,
  paths: string[],
  o: Pack["ownership"],
  mapping: FileMap | undefined,
  project: Project,
  boundRules: readonly string[],
  packageType: unknown,
  release?: NonNullable<Pack["verifiedReleases"]>[number],
  resolveVersion?: (dep: string) => string | undefined,
) {
  const join = (s: string) => path.posix.join(c.consumer, s);
  const configNames = new Set((o?.configs ?? mapping?.configs ?? []).map(join));
  const configPaths = paths.filter((file) => configNames.has(file));
  const configs = lang.sources.filter((sf) => configNames.has(relative(sf)));
  const settingSpecs = mapping?.settingContracts ?? [];
  if (mapping) {
    declareFileChecks(c, mapping);
    c.plan.declare((mapping.collections ?? []).map((x) => x.rule));
    c.plan.declare(settingSpecs.map((spec) => spec.rule));
    c.plan.domain("file layout", ["layout"]);
    c.plan.scanned("file layout", "layout");
  }
  const settingRules = settingSpecs.map((spec) => spec.rule);
  const settingInputs = configPaths.map((file) => {
    const key = JSON.stringify(["entry settings", file]);
    c.plan.expect(key, settingRules);
    return { c: c.candidate(key), file };
  });
  let settingsEvaluated = false;
  function evaluateSettings(obj?: Fields, cause?: Place) {
    if (settingsEvaluated) return;
    settingsEvaluated = true;
    evaluateCandidates(
      settingInputs.map(({ c: scoped, file }) => () => {
        const site = { file, line: 1 };
        for (const spec of settingSpecs) {
          if ("field" in spec) {
            const value = obj?.read(spec.field);
            const expression = obj?.expressions.get(spec.field);
            const at = expression ? place(expression) : site;
            if (obj && value == null) {
              scoped.inapplicable(spec.rule, at);
              continue;
            }
            const valid = obj && checkSetting(lang, spec, value, obj);
            if (valid === undefined)
              scoped.gap(
                "Unresolved configuration field " + spec.field,
                at,
                [spec.rule.id],
                obj ? at : cause,
              );
            // Some release tests cover invalid values only within the
            // expected container type. Preserve other failures as advice.
            const advisory =
              valid === false &&
              "expect" in spec &&
              spec.advisoryOnTypeMismatch &&
              (spec.expect === "nonEmptyStringList"
                ? !Array.isArray(value)
                : typeof value !== "string");
            scoped.check(
              advisory ? { ...spec.rule, advisory: true } : spec.rule,
              advisory ? JSON.stringify([file, "type mismatch"]) : file,
              at,
              valid === false,
              "disjointWith" in spec
                ? spec.field + " overlaps " + spec.disjointWith
                : "Invalid configuration field " + spec.field,
            );
            continue;
          }
          const when = obj?.read(spec.when.field);
          if (obj && !(when instanceof Failure) && when !== spec.when.equals) {
            scoped.inapplicable(spec.rule, site);
            continue;
          }
          const values = spec.fields.map((k) => obj?.read(k));
          const invalid = values.some(
            (v) =>
              !(v instanceof Failure) &&
              (spec.reject === "true" ? v === true : !!v),
          );
          const uncertain =
            !obj ||
            when instanceof Failure ||
            (!invalid && values.some((v) => v instanceof Failure));
          if (uncertain)
            scoped.gap(
              "Unresolved configuration combination",
              site,
              [spec.rule.id],
              obj ? site : cause,
            );
          scoped.check(
            spec.rule,
            file,
            site,
            !uncertain && invalid,
            spec.when.field + " conflicts with " + spec.fields.join(" or "),
          );
        }
      }),
    );
  }
  const unresolved = (...args: Parameters<Context["gap"]>) => {
    evaluateSettings(undefined, args[3] ?? args[1]);
    if (mapping) c.plan.partial("file layout");
    if (o) {
      c.plan.scanned("ownership discovery", "layout");
      c.plan.partial("ownership discovery");
    }
    c.gap(...args);
  };
  const root = o?.roots
    .map(join)
    .find((dir) => paths.some((f) => f.startsWith(dir + "/")));
  let settings: Fields | undefined;
  let extensions = o?.extensions ?? [];
  const layout = mapping?.pluginLayout;
  if (
    !configPaths.length &&
    o?.unsupportedConfigs?.some((name) => paths.includes(join(name)))
  )
    return unresolved("Unsupported configuration filename");
  if (
    layout &&
    paths.some((file) => layout.unsupported.map(join).includes(file))
  )
    return unresolved("Unsupported layout configuration");
  if (!o && configs.length && !layout)
    return unresolved(
      "Custom file layout configuration needs review",
      place(configs[0]),
    );
  if (
    Object.keys(release?.uncertainConfigs ?? {}).some((name) =>
      configPaths.includes(join(name)),
    )
  )
    return unresolved("Configuration filename not verified for this release");
  if (configPaths.length > 1) return unresolved("Multiple configuration files");
  if (configs.length !== configPaths.length)
    return unresolved("Unavailable configuration source");
  // A configuration that cannot be read, for example behind an unknown plugin,
  // seldom changes the file extensions. Check the default layout, but only as
  // advice, unless the file itself mentions the extension setting.
  const assume = (
    sf: ts.SourceFile,
    reason: string,
    at: Place = place(sf),
  ) => {
    unresolved(reason, place(sf), undefined, at);
    if (!o || layout || sf.text.includes(o.field)) return false;
    settings = new Fields();
    settings.opaque = true;
    project.assumed = true;
    project.unread = at;
    c = assumed(
      c,
      " (assumes the default " +
        o.field +
        ", the configuration is not readable)",
      { reason, file: at.file, line: at.line },
    );
    return true;
  };
  config: if (configs.length && (o || layout)) {
    const sf = configs[0];
    const expr = configExport(lang, sf, packageType);
    if (expr instanceof Failure) {
      if (!assume(sf, expr.reason)) return;
      break config;
    }
    if (layout && mapping) {
      const projected = expr && layoutTrees(lang, expr, layout, mapping.trees);
      if (!projected)
        return unresolved("Cannot resolve plugin layout", place(sf));
      if (o) {
        c.plan.scanned("ownership discovery", "layout");
        c.plan.partial("ownership discovery");
        c.gap("Plugin layout overrides ownership roots", place(sf));
      }
      evaluateSettings();
      return mapFiles(
        c,
        lang,
        paths,
        { ...mapping, trees: projected },
        extensions,
        project,
        undefined,
        place(sf),
      );
    }
    if (!o) return;
    const unwrapped =
      expr && !(expr instanceof Fields) && mapping?.configWrappers?.length
        ? unwrapConfig(lang, expr, mapping.configWrappers, resolveVersion)
        : undefined;
    const configExpr = unwrapped ? unwrapped.expr : expr;
    const value =
      configExpr instanceof Fields
        ? configExpr
        : configExpr && lang.value(configExpr);
    const raw =
      !mapping?.configFactory ||
      value instanceof Fields ||
      value instanceof Failure
        ? value
        : lang.project(
            value,
            false,
            mapping.configFactory === "unusedParameters",
          );
    let obj =
      mapping?.configFactory && raw instanceof Failure ? settled(raw) : raw;
    if (!(obj instanceof Fields)) {
      const at = configExpr && !(configExpr instanceof Fields) && configExpr;
      if (
        !assume(sf, "Cannot resolve configuration", at ? place(at) : undefined)
      )
        return;
      break config;
    }
    const immediate = raw === obj;
    if (release?.ignoredSettings || unwrapped?.modified.size) {
      // Leave shared source values intact for other consumers and analyses.
      const effective = new Fields(obj);
      effective.opaque = obj.opaque;
      for (const k of obj.maybe) effective.maybe.add(k);
      for (const [key, expression] of obj.expressions)
        effective.expressions.set(key, expression);
      for (const key of unwrapped?.modified ?? []) {
        effective.delete(key);
        effective.expressions.delete(key);
        effective.maybe.add(key);
      }
      for (const field of Object.keys(release?.ignoredSettings ?? {})) {
        effective.maybe.delete(field);
        if (obj.opaque) effective.set(field, undefined);
        else effective.delete(field);
        effective.expressions.delete(field);
      }
      obj = effective;
    }
    settings = obj;
    project.config = { settings: obj, site: place(sf), immediate };
    evaluateSettings(obj);
    if (mapping?.collections)
      collections(c, lang, sf, obj, mapping.collections);
    for (const field of mapping?.fields ?? []) {
      if (!obj.has(field)) continue;
      const val = obj.read(field);
      const status =
        val instanceof Failure
          ? "unknown"
          : Array.isArray(val)
            ? "list"
            : typeof val;
      c.observe(place(sf), "setting", field, status, undefined, undefined, {
        shape: status,
        immediate: project.config.immediate,
        ...(Array.isArray(val) ? { items: val.length } : {}),
      });
    }
    for (const item of mapping?.objects ?? []) {
      const value = obj.read(item.field);
      if (value instanceof Fields)
        c.observe(
          place(sf),
          "feature",
          item.feature,
          "configuration",
          item.field,
          undefined,
          {
            fields: item.keys.filter((k) => value.has(k)),
            complete: !value.opaque,
            options: item.keys
              .filter((k) => value.has(k))
              .map((k) => k + "=" + describe(value.read(k))),
          },
        );
    }
    for (const label of mapping?.labels ?? [])
      if (obj.read(label.field) === label.equals)
        c.observe(
          place(sf),
          "feature",
          label.feature,
          "configuration",
          label.field,
          undefined,
          { immediate: project.config.immediate },
        );
    const list = obj.read(o.field);
    if (list != null) {
      if (
        !Array.isArray(list) ||
        !list.length ||
        !list.every((v) => typeof v === "string" && v.length)
      )
        // Direct setting contracts were evaluated before layout selection.
        // Their own gaps still apply to dynamic values.
        return unresolved(
          "Unknown " + o.field,
          place(sf),
          boundRules.filter(
            (id) => !settingRules.some((rule) => rule.id === id),
          ),
        );
      extensions = list as string[];
    }
  }
  evaluateSettings();
  if (mapping)
    mapFiles(
      c,
      lang,
      paths,
      mapping,
      extensions,
      project,
      settings,
      configs[0] && place(configs[0]),
    );
  if (!o) return;
  if (!project.assumed) c.plan.scanned("ownership discovery", "layout");
  if (!root) return;
  c.plan.domain("ownership paths", paths, true);
  const segments = new Map<string, Map<string, string[]>>();
  for (const file of paths) {
    c.plan.scanned("ownership paths", file);
    if (
      file.endsWith("/") ||
      !file.startsWith(root + "/") ||
      file
        .slice(root.length + 1)
        .split("/")
        .some((s) => s.startsWith(o.ignorePrefix))
    )
      continue;
    const stem = [o.primary, o.exclusive].find((s) =>
      extensions.some((ext) => path.posix.basename(file) === s + "." + ext),
    );
    if (!stem) continue;
    const dir = path.posix.dirname(file);
    const roles = segments.get(dir) ?? new Map<string, string[]>();
    roles.set(stem, [...(roles.get(stem) ?? []), file]);
    segments.set(dir, roles);
    c.observe({ file, line: 1 }, "owner", dir, stem);
  }
  const candidates = Array.from(segments, ([dir, roles]) => {
    c.plan.expect(dir, [o.rule]);
    const scoped = c.partition(dir).candidate(dir);
    return () => {
      const a = roles.get(o.primary) ?? [];
      const b = roles.get(o.exclusive) ?? [];
      const ambiguous = a.length > 1 || b.length > 1;
      if (ambiguous)
        scoped.gap("Ambiguous owners in " + dir, undefined, [o.rule.id]);
      scoped.check(
        o.rule,
        dir,
        { file: a[0] ?? b[0], line: 1 },
        !ambiguous && !!(a.length && b.length),
        o.primary + " conflicts with " + o.exclusive + " in " + dir,
        b.map((file) => ({ file, line: 1 })),
      );
    };
  });
  evaluateCandidates(candidates, "ownership");
}
export function options(
  c: Context,
  lang: Language,
  o: NonNullable<Pack["options"]>,
) {
  for (const sf of lang.sources)
    lang.syntax(sf).directCalls.forEach((n) => {
      lang.tick();
      if (
        !ts.isIdentifier(n.expression) ||
        n.expression.text !== o.callee ||
        lang.checker.getSymbolAtLocation(n.expression)
      )
        return;
      const arg = n.arguments[o.argument];
      if (!arg) return;
      const v = lang.value(arg);
      for (const keys of o.fields) {
        let x: Value = v;
        for (const k of keys)
          x =
            x instanceof Fields
              ? x.read(k)
              : x instanceof Failure
                ? x
                : undefined;
        const value =
          x instanceof Failure
            ? "unknown"
            : typeof x === "object"
              ? "complex"
              : String(x);
        c.observe(place(n), "option", keys.join("."), value, o.source);
      }
    });
}
