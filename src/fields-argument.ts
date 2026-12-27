import ts from "typescript";
import {
  Closure,
  Failure,
  Fields,
  Language,
  Value,
  guaranteedPresent,
  unbox,
} from "./language";
import { Selector } from "./pack";
import {
  matchString,
  isFunctionNode,
  matchPlainObject,
  matchArrayBounds,
  matchNumber,
} from "./fields-constraints";
import { matchFunction } from "./fields-function";
import { matchInstanceOf } from "./fields-instance-of";
import {
  isGuaranteedNonNullishExpression,
  isGuaranteedTruthy,
  exprNoInterpolatedString,
  sqlTextIsBound,
  exprNotString,
} from "./fields-expression";

type ArgumentContract = NonNullable<Selector["argumentContract"]>;
// `undefined` itself, `void 0`, or a constant of the same file that holds it.
function holdsUndefined(lang: Language, expr: ts.Expression, depth = 0): boolean {
  const e = unbox(expr);
  if (ts.isVoidExpression(e)) return ts.isNumericLiteral(unbox(e.expression));
  if (!ts.isIdentifier(e) || depth > 8) return false;
  const d = lang.declaration(e);
  if (!d) return e.text === "undefined";
  return (
    ts.isVariableDeclaration(d) &&
    ts.isIdentifier(d.name) &&
    !!d.initializer &&
    !!(d.parent.flags & ts.NodeFlags.Const) &&
    d.getSourceFile() === e.getSourceFile() &&
    holdsUndefined(lang, d.initializer, depth + 1)
  );
}
function argumentTruth(
  lang: Language,
  arg: ts.Expression | undefined,
  value: Value,
) {
  if (!arg) return false;
  const expr = unbox(arg);
  // An absent own field can still resolve through the runtime prototype.
  if (value === undefined)
    return holdsUndefined(lang, expr) ? false : undefined;
  if (!(value instanceof Failure)) return !!value;
  if (!ts.isIdentifier(expr)) return;
  const decl = lang.declaration(expr);
  if (
    decl &&
    ts.isEnumDeclaration(decl) &&
    ts.isSourceFile(decl.parent) &&
    decl.parent === expr.getSourceFile() &&
    decl.end <= expr.pos &&
    !decl.modifiers?.some(
      (m) =>
        m.kind === ts.SyntaxKind.DeclareKeyword ||
        m.kind === ts.SyntaxKind.ConstKeyword,
    ) &&
    !lang.modified(decl)
  )
    return true;
}

function atPath(value: Value, path: string[]) {
  for (const key of path) {
    if (value == null) return undefined;
    if (!(value instanceof Fields)) return new Failure("unknown option owner");
    value = value.read(key);
  }
  return value;
}

function argumentPresent(
  lang: Language,
  arg: ts.Expression | undefined,
  depth = 0,
): boolean | undefined {
  if (!arg) return false;
  if (depth > 8) return undefined;
  const u = unbox(arg);
  if (u.kind === ts.SyntaxKind.NullKeyword || ts.isVoidExpression(u))
    return false;
  if (ts.isIdentifier(u) && u.text === "undefined" && !lang.declaration(u))
    return false;
  if (ts.isConditionalExpression(u)) {
    const t = argumentPresent(lang, u.whenTrue, depth + 1);
    const f = argumentPresent(lang, u.whenFalse, depth + 1);
    if (t === true && f === true) return true;
    if (t === false && f === false) return false;
    return undefined;
  }
  const value = lang.value(arg);
  if (!(value instanceof Failure)) {
    return value != null;
  }
  return true;
}

function argumentResult(
  lang: Language,
  test: ArgumentContract["test"],
  arg: ts.Expression | undefined,
  target?: string,
): boolean | undefined {
  if (test.kind === "anyOf") {
    let sawUnknown = false;
    for (const sub of test.tests) {
      const r = argumentResult(lang, sub, arg, target);
      if (r === true) return true;
      if (r === undefined) sawUnknown = true;
    }
    return sawUnknown ? undefined : false;
  }
  if (test.kind === "present") return argumentPresent(lang, arg);
  if (test.kind === "noInterpolatedString") {
    if (!arg) return test.allowMissing ? true : undefined;
    const result = exprNoInterpolatedString(
      lang,
      arg,
      Boolean(test.allowObject),
    );
    return test.sqlValues && result === false
      ? sqlTextIsBound(
          lang,
          arg,
          Boolean(test.allowObject),
          test.sqlValues === "everyStatement",
        )
      : result;
  }
  if (test.kind === "notString") {
    if (!arg) return test.allowMissing ? true : undefined;
    return exprNotString(lang, arg);
  }
  if (test.kind === "decoratorTarget")
    return target ? !test.reject.some((t) => t === target) : undefined;
  if (test.kind === "rejectDerived") {
    const init = arg && unbox(arg);
    if (!init || !ts.isNewExpression(init)) return;
    const direct = lang.origin(init.expression);
    const base = test.base.from + "#" + test.base.name;
    if (direct === base) return true;
    const d = lang.declaration(init.expression);
    if (
      !d ||
      !ts.isClassDeclaration(d) ||
      lang.modified(d) ||
      ts.getDecorators(d)?.length ||
      d.members.length ||
      !ts.isSourceFile(d.parent)
    )
      return;
    const ext = d.heritageClauses?.find(
      (h) => h.token === ts.SyntaxKind.ExtendsKeyword,
    )?.types[0];
    if (ext && lang.origin(ext.expression) === base) return false;
    return;
  }
  const value =
    arg && !holdsUndefined(lang, arg) ? lang.value(arg) : undefined;
  if (test.kind === "requiredTruthy") return argumentTruth(lang, arg, value);
  if (value instanceof Failure) {
    if (test.kind === "instanceOf" && arg)
      return matchInstanceOf(lang, value, arg, test);
    if (test.kind === "function" && !test.path?.length && !test.whenTruthy && arg)
      return matchFunction(lang, value, arg, test, false);
    if (
      test.kind === "nonNullish" &&
      arg &&
      isGuaranteedNonNullishExpression(arg)
    )
      return true;
    if (test.kind === "notFunction" && arg) {
      const u = unbox(arg);
      if (
        ts.isStringLiteralLike(u) ||
        ts.isTemplateExpression(u) ||
        ts.isNumericLiteral(u) ||
        ts.isBigIntLiteral(u) ||
        ts.isArrayLiteralExpression(u) ||
        ts.isObjectLiteralExpression(u) ||
        ts.isNewExpression(u) ||
        ts.isRegularExpressionLiteral(u) ||
        u.kind === ts.SyntaxKind.TrueKeyword ||
        u.kind === ts.SyntaxKind.FalseKeyword ||
        u.kind === ts.SyntaxKind.NullKeyword
      )
        return true;
    }
    if (test.kind === "notPlainObject" && arg) {
      const u = unbox(arg);
      if (ts.isObjectLiteralExpression(u)) return false;
      if (
        ts.isStringLiteralLike(u) ||
        ts.isTemplateExpression(u) ||
        ts.isNumericLiteral(u) ||
        ts.isBigIntLiteral(u) ||
        ts.isArrayLiteralExpression(u) ||
        ts.isArrowFunction(u) ||
        ts.isFunctionExpression(u) ||
        ts.isRegularExpressionLiteral(u) ||
        u.kind === ts.SyntaxKind.TrueKeyword ||
        u.kind === ts.SyntaxKind.FalseKeyword ||
        u.kind === ts.SyntaxKind.NullKeyword
      )
        return true;
    }
    return;
  }
  if (
    value === undefined &&
    arg &&
    argumentTruth(lang, arg, value) === undefined
  )
    return;
  switch (test.kind) {
    case "prefix":
      return typeof value === "string"
        ? value.startsWith(test.prefix)
        : undefined;
    case "nonNullish":
      return value != null;
    case "array":
      if (value === undefined && test.allowMissing) return true;
      if (value === null && test.allowNull) return true;
      if (Array.isArray(value)) {
        const boundsOk = matchArrayBounds(lang, value, test);
        if (boundsOk === false) return false;
        let sawUnknown = boundsOk === undefined;
        const elSites = lang.sites.get(value);
        if (test.element) {
          for (let i = 0; i < value.length; i++) {
            const elSite = elSites?.[i];
            if (elSite && ts.isSpreadElement(elSite)) {
              sawUnknown = true;
              continue;
            }
            const elExpr =
              elSite && ts.isExpression(elSite) && !lang.derived.has(value)
                ? elSite
                : undefined;
            if (test.element.kind === "notAwaited") {
              if (elExpr && ts.isAwaitExpression(unbox(elExpr))) return false;
              continue;
            }
            const el = value[i];
            if (test.element.kind === "instanceOf") {
              const r = matchInstanceOf(lang, el, elExpr, test.element);
              if (r === false) return false;
              if (r === undefined) sawUnknown = true;
              continue;
            }
            if (test.element.kind === "function") {
              const r = matchFunction(lang, el, elExpr, test.element, false);
              if (r === false) return false;
              if (r === undefined) sawUnknown = true;
              continue;
            }
            if (el instanceof Failure) {
              sawUnknown = true;
              continue;
            }
            if (
              test.element.kind === "string" ||
              test.element.kind === "nonEmptyString"
            ) {
              const r = matchString(
                el,
                test.element,
                test.element.kind === "nonEmptyString",
              );
              if (r === false) return false;
              if (r === undefined) sawUnknown = true;
              continue;
            }
            if (test.element.kind === "plainObject") {
              const r = matchPlainObject(el, test.element, elExpr);
              if (r === false) return false;
              if (r === undefined) sawUnknown = true;
              continue;
            }
            if (test.element.kind === "number") {
              const r = matchNumber(el, test.element);
              if (r === false) return false;
              if (r === undefined) sawUnknown = true;
              continue;
            }
            if (test.element.kind === "oneOf") {
              if (
                typeof el === "string" ||
                typeof el === "number" ||
                typeof el === "boolean"
              ) {
                if (!test.element.values.includes(el)) return false;
                continue;
              }
              return false;
            }
          }
        }
        return sawUnknown ? undefined : true;
      }
      if (
        value === null ||
        value === undefined ||
        value instanceof Fields ||
        value instanceof Closure ||
        typeof value !== "object"
      )
        return false;
      return;
    case "plainObject":
      if (value === undefined && test.allowMissing) return true;
      if (value === null && test.allowNull) return true;
      return matchPlainObject(value, test, arg);
    case "string":
      if (value === undefined && test.allowMissing) return true;
      if (value === null && test.allowNull) return true;
      return matchString(value, test, false);
    case "nonEmptyString":
      if (value === undefined && test.allowMissing) return true;
      if (value === null && test.allowNull) return true;
      return matchString(value, test, true);
    case "instanceOf":
      if (value === undefined && test.allowMissing) return true;
      if (value === null && test.allowNull) return true;
      return matchInstanceOf(lang, value, arg, test);
    case "number":
      if (value === undefined && test.allowMissing) return true;
      if (value === null && test.allowNull) return true;
      return matchNumber(value, test);
    case "oneOf":
      if (value === undefined && test.allowMissing) return true;
      if (value === null && test.allowNull) return true;
      if (
        typeof value === "string" ||
        typeof value === "number" ||
        typeof value === "boolean"
      )
        return test.values.includes(value);
      if (
        value === null ||
        value === undefined ||
        Array.isArray(value) ||
        value instanceof Fields ||
        value instanceof Closure
      )
        return false;
      return;
    case "notEquals":
      if (value === undefined) return test.allowMissing ? true : true;
      if (value === null) return test.allowNull === false ? false : true;
      if (
        typeof value === "string" ||
        typeof value === "number" ||
        typeof value === "boolean"
      )
        return !test.values.includes(value);
      if (
        Array.isArray(value) ||
        value instanceof Fields ||
        value instanceof Closure
      )
        return true;
      return;
    case "notFunction":
      if (value === undefined) return test.allowMissing ? true : undefined;
      if (value instanceof Closure) return false;
      if (isFunctionNode(value)) return false;
      if (
        value === null ||
        typeof value !== "object" ||
        Array.isArray(value) ||
        value instanceof Fields
      )
        return true;
      return;
    case "notPlainObject":
      if (value === undefined) return test.allowMissing ? true : undefined;
      if (value instanceof Fields) return false;
      if (
        value === null ||
        typeof value !== "object" ||
        Array.isArray(value) ||
        value instanceof Closure ||
        (typeof value === "object" && "kind" in value)
      )
        return true;
      return;
    case "atLeastOnePresent": {
      if (value === undefined) return test.allowMissing ? true : false;
      if (value === null) return false;
      if (!(value instanceof Fields)) {
        if (
          Array.isArray(value) ||
          value instanceof Closure ||
          typeof value !== "object"
        )
          return false;
        return;
      }
      let sawUnknown = false;
      for (const k of test.fields) {
        const v = value.read(k);
        if (v instanceof Failure) {
          const expr = value.expressions.get(k);
          if (expr && guaranteedPresent(lang, expr)) return true;
          sawUnknown = true;
          continue;
        }
        if (v !== undefined && v !== null) return true;
      }
      if (
        sawUnknown ||
        value.opaque ||
        test.fields.some((k) => value.maybe.has(k))
      )
        return;
      return false;
    }
    case "constructor":
      if (value === null) return true;
      if (
        Array.isArray(value) ||
        value instanceof Fields ||
        typeof value !== "object"
      )
        return false;
      if ("kind" in value) {
        if (ts.isArrowFunction(value)) return false;
        if (ts.isClassDeclaration(value)) return true;
      }
      return;
    case "function": {
      if (test.whenTruthy) {
        const guard = atPath(value, test.whenTruthy);
        if (guard instanceof Failure) return;
        if (!guard) return true;
      }
      const fn = atPath(value, test.path ?? []);
      if (fn instanceof Failure) {
        if (!test.path?.length && arg)
          return matchFunction(lang, fn, arg, test, false);
        return;
      }
      if (fn === undefined && test.allowMissing) return true;
      if (fn === null && test.allowNull) return true;
      return matchFunction(
        lang,
        fn,
        !test.path?.length ? arg : undefined,
        test,
        false,
      );
    }
    case "nonNullFields":
      if (value == null) return true;
      if (!(value instanceof Fields)) return;
      const options = test.fields.map((k) => value.read(k));
      if (options.includes(null)) return false;
      return options.some((v) => v instanceof Failure) ? undefined : true;
    case "exactlyOneTruthy":
    case "exclusiveTruthy": {
      if (value == null) return test.kind === "exclusiveTruthy";
      if (!(value instanceof Fields)) return;
      const resolved = test.fields.map((k): boolean | undefined => {
        const v = value.read(k);
        if (v instanceof Failure) {
          const expr = value.expressions.get(k);
          if (expr && isGuaranteedTruthy(lang, expr)) return true;
          return undefined;
        }
        return Boolean(v);
      });
      if (test.kind === "exclusiveTruthy" && resolved.some((v) => v === false))
        return true;
      if (resolved.filter((v) => v === true).length > 1) return false;
      if (resolved.some((v) => v === undefined)) return;
      return test.kind === "exactlyOneTruthy"
        ? resolved.filter((v) => v === true).length === 1
        : !resolved.every((v) => v === true);
    }
  }
}

export { type ArgumentContract, argumentResult };
