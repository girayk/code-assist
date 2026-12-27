import ts from "typescript";
import {
  Language,
  Fields,
  Failure,
  place,
  relative,
  unbox,
  settled,
} from "./language";
import type { runtimeExports } from "./exports";
import { Context } from "./model";
import { resolveEntry } from "./flows/callable";
import { type Flow, traceCalls } from "./flows/trace";
export { callable } from "./flows/callable";

export function planFlows(
  c: Context,
  lang: Language,
  file: string,
  tree: number,
  sf: ts.SourceFile | undefined,
  scope: Set<string>,
  role: string,
  info: ReturnType<typeof runtimeExports>,
  dynamic: boolean,
  flows: Flow[],
  settings?: Fields,
): (() => void)[] {
  const candidates: (() => void)[] = [];
  for (const spec of flows) {
    if (!spec.roles.includes(role) || (spec.kind === "arrayReturn" && !dynamic))
      continue;
    const entries = [...new Set(spec.names)].filter(
      (name) => info.values.has(name) || info.opaque,
    );
    for (const name of entries)
      c.plan.expect(JSON.stringify(["flow", tree, file, role, name]), [
        spec.rule,
      ]);
    if (entries.length)
      candidates.push(() => {
        const mode = flowMode(c, lang, file, role, spec, info, settings);
        for (const name of entries)
          checkFlow(
            c.candidate(JSON.stringify(["flow", tree, file, role, name])),
            lang,
            file,
            sf,
            scope,
            role,
            info,
            spec,
            name,
            mode,
            settings,
          );
      });
  }
  return candidates;
}

function flowMode(
  c: Context,
  lang: Language,
  file: string,
  role: string,
  spec: Flow,
  info: ReturnType<typeof runtimeExports>,
  settings?: Fields,
) {
  if (spec.kind !== "excludeCall" || !spec.whenExport) return "selected";
  const gate = spec.whenExport;
  const disabled = settings?.read(gate.unlessSetting);
  if (disabled === true) return "other";
  const decl = info.targets.get(gate.name);
  if (!decl)
    return info.opaque || info.values.has(gate.name) ? "unknown" : "other";
  const expr =
    ts.isVariableDeclaration(decl) && decl.initializer
      ? unbox(decl.initializer)
      : undefined;
  if (
    disabled instanceof Failure ||
    relative(decl) !== file ||
    !ts.isVariableDeclaration(decl) ||
    !(decl.parent.flags & ts.NodeFlags.Const) ||
    !ts.isVariableStatement(decl.parent.parent) ||
    !decl.parent.parent.modifiers?.some(
      (x) => x.kind === ts.SyntaxKind.ExportKeyword,
    ) ||
    !ts.isIdentifier(decl.name) ||
    decl.name.text !== gate.name ||
    lang.modified(decl) ||
    !expr ||
    !ts.isStringLiteralLike(expr)
  )
    return "unknown";
  const mode = expr.text === gate.equals ? "selected" : "other";
  c.observe(place(decl), "mode", gate.name, mode, role);
  return mode;
}

function checkFlow(
  c: Context,
  lang: Language,
  file: string,
  sf: ts.SourceFile | undefined,
  scope: Set<string>,
  role: string,
  info: ReturnType<typeof runtimeExports>,
  spec: Flow,
  name: string,
  mode: ReturnType<typeof flowMode>,
  settings?: Fields,
) {
  const site = info.values.get(name) ?? { file, line: 1 };
  const key = JSON.stringify([file, role, name]);
  const scoped = c.partition(file, key);
  if (mode === "other") {
    scoped.inapplicable(spec.rule, site);
    return;
  }
  if (mode === "unknown" || info.opaque) {
    const reason =
      mode === "unknown" ? "Unresolved entry mode" : "Unresolved flow exports";
    scoped.gap(reason, site, [spec.rule.id]);
    if (mode === "unknown" || !info.values.has(name)) {
      scoped.check(spec.rule, key, site, false, reason);
      return;
    }
  }
  const decl = info.targets.get(name);
  const resolved = resolveEntry(lang, decl);
  const entry = resolved?.fn;
  const entryEnv = resolved?.env ?? new Map();
  if (
    !sf ||
    !entry ||
    !scope.has(relative(entry)) ||
    (info.opaque && entry.getSourceFile() !== sf)
  ) {
    scoped.gap("Unresolved entry " + name, site, [spec.rule.id]);
    scoped.check(spec.rule, key, site, false, "Unresolved entry");
    return;
  }
  if (spec.kind === "rejectPlainResult") {
    const body = entry.body!;
    const stmt = ts.isBlock(body) ? body.statements[0] : undefined;
    if (
      ts.isBlock(body) &&
      (body.statements.length > 1 || (stmt && !ts.isReturnStatement(stmt)))
    ) {
      const at = place(entry);
      if (stmt && ts.isThrowStatement(stmt)) scoped.inapplicable(spec.rule, at);
      else {
        scoped.gap("Unresolved result flow for " + name, at, [spec.rule.id]);
        scoped.check(spec.rule, key, at, false, "Unresolved result flow");
      }
      return;
    }
    const expr = ts.isBlock(body)
      ? stmt && ts.isReturnStatement(stmt)
        ? stmt.expression
        : undefined
      : body;
    const x = expr && unbox(expr);
    const constructor =
      x &&
      ts.isNewExpression(x) &&
      ts.isIdentifier(x.expression) &&
      spec.constructors.includes(x.expression.text) &&
      !lang.checker.getSymbolAtLocation(x.expression);
    const value = expr ? settled(lang.value(expr)) : undefined;
    const invalid =
      value == null ||
      typeof value !== "object" ||
      Array.isArray(value) ||
      value instanceof Fields;
    const at = place(expr ?? entry);
    if (!constructor && !invalid)
      scoped.gap("Unresolved result for " + name, at, [spec.rule.id]);
    scoped.check(
      spec.rule,
      key,
      at,
      invalid,
      "Unsupported result for " + name,
      entry.getSourceFile() === sf ? [] : [site],
    );
    return;
  }
  if (spec.kind === "excludeCall") {
    traceCalls(scoped, lang, scope, spec, entry, key, site, entryEnv);
    return;
  }
  const value = lang.project(entry);
  const flag = settings?.read(spec.nonemptyWhen);
  const empty = Array.isArray(value) && value.length === 0;
  const unknown =
    value instanceof Failure ||
    (empty && flag !== undefined && typeof flag !== "boolean") ||
    (value instanceof Fields && (value.opaque || value.has("then")));
  const at = place(entry);
  if (unknown) scoped.gap("Unresolved return for " + name, at, [spec.rule.id]);
  const invalid = !Array.isArray(value) || (empty && flag === true);
  c.observe(
    at,
    "return",
    name,
    unknown ? "unknown" : Array.isArray(value) ? "array" : "other",
    role,
    undefined,
    { empty },
  );
  scoped.check(
    spec.rule,
    key,
    at,
    !unknown && invalid,
    name + " requires " + (flag === true ? "a nonempty array" : "an array"),
    entry.getSourceFile() === sf ? [] : [site],
  );
}
