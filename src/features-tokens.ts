import ts from "typescript";
import {
  Failure,
  Fields,
  Language,
  RegisteredSymbol,
  Value,
  identity,
  relative,
  unbox,
} from "./language";
import { Pack } from "./pack";
import { unwrapConstExpr } from "./features-expressions";

type FeatureBinding = NonNullable<Pack["features"]>[number];

function resolveExprIdentity(
  lang: Language,
  expr: ts.Expression,
): { key: string; label: string } | undefined {
  let cur = unbox(expr);
  for (let i = 0; i < 16 && ts.isIdentifier(cur); i++) {
    const ext = lang.origin(cur);
    if (ext) return { key: "origin:" + ext, label: cur.text };
    const decl = lang.declaration(cur);
    if (!decl) return undefined;
    if (ts.isClassDeclaration(decl)) {
      const id = identity(decl);
      return id ? { key: "decl:" + id, label: decl.name?.text ?? id } : undefined;
    }
    if (
      ts.isVariableDeclaration(decl) &&
      decl.initializer &&
      (decl.parent.flags & ts.NodeFlags.Const) &&
      !lang.modified(decl)
    ) {
      const init = unbox(decl.initializer);
      if (ts.isIdentifier(init)) {
        cur = init;
        continue;
      }
      const isTopLevel =
        ts.isVariableDeclarationList(decl.parent) &&
        ts.isVariableStatement(decl.parent.parent) &&
        ts.isSourceFile(decl.parent.parent.parent);
      if (
        isTopLevel &&
        ts.isIdentifier(decl.name) &&
        (ts.isCallExpression(init) || ts.isNewExpression(init))
      ) {
        return {
          key: "const:" + relative(decl) + "#" + decl.name.text,
          label: decl.name.text,
        };
      }
      return undefined;
    }
    return undefined;
  }
  const ext = lang.origin(cur);
  if (ext) return { key: "origin:" + ext, label: cur.getText() };
  return undefined;
}

function tokenIdentity(
  lang: Language,
  expr: ts.Expression | undefined,
  val: Value,
): { key: string; label: string } | undefined {
  if (val instanceof Failure || val === undefined || val === null) {
    return expr ? resolveExprIdentity(lang, expr) : undefined;
  }
  if (typeof val === "string" && val.length) {
    return { key: "string:" + val, label: JSON.stringify(val) };
  }
  if (val instanceof RegisteredSymbol) {
    return { key: "symbol:" + val.key, label: val.key };
  }
  if (typeof val === "object" && "kind" in val && ts.isClassDeclaration(val)) {
    const id = identity(val);
    if (id) return { key: "decl:" + id, label: val.name?.text ?? id };
  }
  if (expr) return resolveExprIdentity(lang, expr);
  return undefined;
}

// A provider written by hand may use the token of a registration. Keep its
// text, or "" when the token is only known at runtime. Skip other tokens.
function customToken(lang: Language, expr: ts.Expression): string[] {
  const item = lang.value(expr);
  const token = item instanceof Fields ? item.read("provide") : item;
  const site = item instanceof Fields ? item.expressions.get("provide") : expr;
  if (typeof token === "string") return [JSON.stringify([null, token])];
  return token instanceof Failure && !(site && lang.origin(unbox(site)))
    ? [JSON.stringify([null, ""])]
    : [];
}

// Tokens may be built from the entity name. A class, its schema, its name and a
// token written by hand can then all mean the same entity.
function mayMatch(
  entry: string,
  channel: string,
  token: { key: string; label: string },
): boolean {
  const kind = (key: string) => key.slice(0, key.indexOf(":"));
  const [scope, key] = JSON.parse(entry) as [string | null, string];
  if (scope !== null)
    return (
      scope === channel &&
      (kind(key) !== kind(token.key) || key.endsWith("#" + token.label))
    );
  return (
    !key ||
    !["decl", "string"].includes(kind(token.key)) ||
    key.includes(token.label.replaceAll('"', ""))
  );
}

function extractRegistered(
  lang: Language,
  call: ts.CallExpression,
  reg: FeatureBinding["register"],
): { tokens: string[]; open: boolean } {
  if (call.arguments.some(ts.isSpreadElement)) return { tokens: [], open: true };
  if (!reg.rest) return registeredBy(lang, call, reg, reg.argument);
  // register(a, b, c): every argument from this one on is an entry.
  const all = call.arguments
    .slice(reg.argument)
    .map((_, i) => registeredBy(lang, call, reg, reg.argument + i));
  return {
    tokens: all.flatMap((x) => x.tokens),
    open: !all.length || all.some((x) => x.open),
  };
}

function registeredBy(
  lang: Language,
  call: ts.CallExpression,
  reg: FeatureBinding["register"],
  argument: number,
): { tokens: string[]; open: boolean } {
  const argExpr = call.arguments[argument];
  if (!argExpr) return { tokens: [], open: true };
  const argUnwrapped = unwrapConstExpr(lang, argExpr);

  // Resolve channel (either positional argument or object field).
  let channel = reg.channel?.fallback ?? "default";
  if (reg.channel) {
    let chVal: Value | undefined;
    if (reg.channel.argument !== undefined && call.arguments[reg.channel.argument]) {
      chVal = lang.value(call.arguments[reg.channel.argument]);
    }
    if (chVal === undefined && reg.channel.field) {
      const obj = lang.value(argUnwrapped);
      if (obj instanceof Fields) chVal = obj.read(reg.channel.field);
    }
    if (chVal !== undefined) {
      if (typeof chVal !== "string" || !chVal) return { tokens: [], open: true };
      channel = chVal;
    }
  }

  // Locate list of entity expressions/values.
  let itemExprs: ts.Expression[] | undefined;
  let itemVals: Value[] | undefined;
  if (reg.entitiesField && ts.isObjectLiteralExpression(argUnwrapped)) {
    if (argUnwrapped.properties.some(ts.isSpreadAssignment))
      return { tokens: [], open: true };
    const prop = argUnwrapped.properties.find(
      (p): p is ts.PropertyAssignment | ts.ShorthandPropertyAssignment =>
        (ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) &&
        (ts.isIdentifier(p.name) || ts.isStringLiteralLike(p.name)) &&
        p.name.text === reg.entitiesField,
    );
    if (!prop) return { tokens: [], open: true };
    const init = unwrapConstExpr(
      lang,
      ts.isPropertyAssignment(prop) ? prop.initializer : prop.name,
    );
    if (ts.isArrayLiteralExpression(init)) {
      if (init.elements.some((e) => ts.isSpreadElement(e) || ts.isOmittedExpression(e)))
        return { tokens: [], open: true };
      itemExprs = [...init.elements];
    } else {
      const v = lang.value(init);
      if (!Array.isArray(v)) return { tokens: [], open: true };
      itemVals = v;
    }
  } else if (reg.list) {
    if (ts.isArrayLiteralExpression(argUnwrapped)) {
      if (
        argUnwrapped.elements.some(
          (e) => ts.isSpreadElement(e) || ts.isOmittedExpression(e),
        )
      )
        return { tokens: [], open: true };
      itemExprs = [...argUnwrapped.elements];
    } else {
      const v = lang.value(argUnwrapped);
      if (!Array.isArray(v)) return { tokens: [], open: true };
      itemVals = v;
    }
  } else {
    itemExprs = [argUnwrapped];
  }

  const tokens: string[] = [];
  let open = false;
  if (itemExprs) {
    for (const el of itemExprs) {
      lang.tick();
      let targetExpr: ts.Expression | undefined = el;
      let val: Value;
      if (reg.field) {
        const obj = lang.value(el);
        if (!(obj instanceof Fields)) {
          open = true;
          continue;
        }
        val = obj.read(reg.field);
        targetExpr = obj.expressions.get(reg.field);
      } else {
        val = lang.value(el);
      }
      const id = tokenIdentity(lang, targetExpr, val);
      if (!id) open = true;
      else tokens.push(JSON.stringify([channel, id.key]));
    }
  } else if (itemVals) {
    for (const v of itemVals) {
      lang.tick();
      const val = reg.field
        ? v instanceof Fields
          ? v.read(reg.field)
          : undefined
        : v;
      const expr = reg.field && v instanceof Fields ? v.expressions.get(reg.field) : undefined;
      const id = tokenIdentity(lang, expr, val);
      if (!id) open = true;
      else tokens.push(JSON.stringify([channel, id.key]));
    }
  }
  return { tokens, open };
}

export {
  type FeatureBinding,
  tokenIdentity,
  customToken,
  mayMatch,
  extractRegistered,
};
