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
  settled,
} from "./language";
import { type Cause, Context, type Rule } from "./model";
import { collections } from "./collections";
import { describe } from "./shape";
import { declareFileChecks, mapFiles } from "./routes";
import { Pack, FileMap } from "./pack";
import { configExport, unwrapConfig } from "./owners/config";
import { layoutTrees } from "./owners/layout";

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
