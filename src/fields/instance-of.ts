import ts from "typescript";
import { Closure, Fields, Language, Value, unbox } from "../language";

const ERROR_BUILTINS = new Set([
  "Error",
  "TypeError",
  "RangeError",
  "SyntaxError",
  "ReferenceError",
  "URIError",
  "EvalError",
  "AggregateError",
]);
const DISJOINT_BUILTINS = new Set([
  "Date",
  "RegExp",
  "URL",
  "URLSearchParams",
  "Map",
  "Set",
  "WeakMap",
  "WeakSet",
  "Promise",
  "Array",
  "Number",
  "String",
  "Boolean",
  "AbortController",
  ...ERROR_BUILTINS,
]);
const BUFFER_FACTORIES = new Set([
  "from",
  "alloc",
  "allocUnsafe",
  "allocUnsafeSlow",
  "concat",
]);
const ABORT_SIGNAL_FACTORIES = new Set(["timeout", "abort", "any"]);
const ABORT_SIGNAL_TYPES = ["AbortSignal", "EventTarget", "Object"];
const NODE_GLOBALS =
  /^(?:node:)?(?:buffer#(Buffer)|url#(URL|URLSearchParams)|(process|console)#default)$/;

// An import without a local declaration is not the global of the same name.
export function builtinName(
  lang: Language,
  n: ts.Expression,
): string | undefined {
  if (!ts.isIdentifier(n)) return undefined;
  if (!lang.valueSymbol(n)) return n.text;
  const match = NODE_GLOBALS.exec(lang.origin(n) ?? "");
  return match?.slice(1).find(Boolean);
}

function exprInstanceOf(
  lang: Language,
  expr: ts.Expression,
  spec: { classes: readonly string[]; from?: string },
  depth = 0,
): boolean | undefined {
  if (depth > 8) return undefined;
  const u = unbox(expr);
  const accepts = (...names: string[]) =>
    !spec.from && names.some((name) => spec.classes.includes(name));
  if (ts.isRegularExpressionLiteral(u)) return accepts("RegExp", "Object");
  if (ts.isArrayLiteralExpression(u)) return accepts("Array", "Object");
  if (ts.isObjectLiteralExpression(u)) return accepts("Object");
  if (ts.isArrowFunction(u) || ts.isFunctionExpression(u))
    return accepts("Function", "Object");
  if (
    ts.isStringLiteralLike(u) ||
    ts.isTemplateExpression(u) ||
    ts.isNumericLiteral(u) ||
    (ts.isPrefixUnaryExpression(u) &&
      (u.operator === ts.SyntaxKind.MinusToken ||
        u.operator === ts.SyntaxKind.PlusToken) &&
      ts.isNumericLiteral(unbox(u.operand))) ||
    ts.isBigIntLiteral(u) ||
    u.kind === ts.SyntaxKind.TrueKeyword ||
    u.kind === ts.SyntaxKind.FalseKeyword
  )
    return false;
  if (ts.isNewExpression(u)) {
    const ctor = unbox(u.expression);
    const name = builtinName(lang, ctor);
    if (spec.from) {
      const orig = lang.origin(ctor);
      if (orig && spec.classes.some((c) => orig === spec.from + "#" + c))
        return true;
      // A module can re-export the global of the same name.
      if (name && DISJOINT_BUILTINS.has(name) && !spec.classes.includes(name))
        return false;
      return undefined;
    }
    if (name) {
      if (spec.classes.includes(name)) return true;
      if (spec.classes.includes("Error") && ERROR_BUILTINS.has(name))
        return true;
      if (spec.classes.includes("Uint8Array") && name === "Buffer") return true;
      if (spec.classes.includes("Object")) return true;
      if (DISJOINT_BUILTINS.has(name)) return false;
    }
    return undefined;
  }
  if (ts.isCallExpression(u) && !ts.isOptionalChain(u) && !spec.from) {
    const callee = unbox(u.expression);
    if (
      ts.isPropertyAccessExpression(callee) &&
      !ts.isOptionalChain(callee)
    ) {
      const host = builtinName(lang, unbox(callee.expression));
      const method = callee.name.text;
      if (host === "Buffer" && BUFFER_FACTORIES.has(method))
        return accepts("Buffer", "Uint8Array", "Object");
      if (host === "AbortSignal" && ABORT_SIGNAL_FACTORIES.has(method))
        return accepts(...ABORT_SIGNAL_TYPES);
    }
  }
  if (
    ts.isPropertyAccessExpression(u) &&
    !ts.isOptionalChain(u) &&
    !spec.from &&
    u.name.text === "signal"
  ) {
    const hostResult = exprInstanceOf(
      lang,
      u.expression,
      { classes: ["AbortController"] },
      depth + 1,
    );
    if (hostResult === true) return accepts(...ABORT_SIGNAL_TYPES);
  }
  if (ts.isIdentifier(u)) {
    const d = lang.declaration(u);
    if (
      d &&
      ts.isVariableDeclaration(d) &&
      d.initializer &&
      d.parent.flags & ts.NodeFlags.Const &&
      !lang.modified(d)
    )
      return exprInstanceOf(lang, d.initializer, spec, depth + 1);
  }
  return undefined;
}

function matchInstanceOf(
  lang: Language,
  v: Value,
  expr: ts.Expression | undefined,
  spec: { classes: readonly string[]; from?: string },
): boolean | undefined {
  if (expr) {
    const r = exprInstanceOf(lang, expr, spec);
    if (r !== undefined) return r;
  }
  if (v === null || v === undefined || typeof v !== "object") return false;
  const kind = Array.isArray(v)
    ? "Array"
    : v instanceof Fields
      ? "Object"
      : v instanceof Closure
        ? "Function"
        : undefined;
  if (!kind) return undefined;
  return (
    !spec.from &&
    (spec.classes.includes(kind) || spec.classes.includes("Object"))
  );
}

export { matchInstanceOf };
