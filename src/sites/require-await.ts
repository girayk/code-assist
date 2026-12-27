import ts from "typescript";
import { Closure, Language, unbox, walk, Fields, Failure } from "../language";

function isUnhandledCallStatement(node: ts.Node): boolean {
  let cur: ts.Node = node;
  while (
    cur.parent &&
    (ts.isParenthesizedExpression(cur.parent) ||
      ts.isAsExpression(cur.parent) ||
      ts.isSatisfiesExpression(cur.parent) ||
      ts.isNonNullExpression(cur.parent) ||
      ts.isTypeAssertionExpression(cur.parent))
  ) {
    cur = cur.parent;
  }
  return Boolean(
    cur.parent &&
      ts.isExpressionStatement(cur.parent) &&
      cur.parent.expression === cur,
  );
}

// const request = build().add(1); request.add(2); await request;
// A step of a mutable builder is not lost when the stored builder is used.
function continuesStoredChain(
  lang: Language,
  call: ts.CallExpression,
  isStep: (name: string) => boolean,
): boolean {
  const rootOf = (e: ts.Expression) => {
    let root = unbox(e);
    while (ts.isCallExpression(root) || ts.isPropertyAccessExpression(root))
      root = unbox(root.expression);
    return root;
  };
  const root = rootOf(call);
  const d = ts.isIdentifier(root) && lang.declaration(root);
  if (!d || !ts.isVariableDeclaration(d) || !d.initializer) return false;
  const init = unbox(d.initializer);
  if (
    !ts.isCallExpression(init) ||
    !ts.isPropertyAccessExpression(init.expression) ||
    !isStep(init.expression.name.text)
  )
    return false;
  let used = false;
  walk(d.getSourceFile(), (n) => {
    lang.tick();
    if (
      used ||
      !ts.isIdentifier(n) ||
      n === root ||
      n === d.name ||
      n.text !== root.text ||
      lang.declaration(n) !== d
    )
      return;
    let end: ts.Node = n;
    while (
      (ts.isPropertyAccessExpression(end.parent) ||
        ts.isCallExpression(end.parent)) &&
      end.parent.expression === end
    )
      end = end.parent;
    // request.buffer().end(done) sends the request without a promise.
    let last: ts.Node = end;
    while (ts.isCallExpression(last) || ts.isPropertyAccessExpression(last)) {
      if (
        ts.isCallExpression(last) &&
        ts.isPropertyAccessExpression(last.expression) &&
        (!isStep(last.expression.name.text) || isLastArgCallback(lang, last))
      )
        break;
      last = unbox(last.expression);
    }
    used = !isUnhandledCallStatement(end) || ts.isCallExpression(last);
  });
  return used;
}

// load().id and const { id } = load() read the promise, not its result.
function readsPromise(call: ts.Node): boolean {
  let cur = call;
  while (ts.isExpression(cur.parent) && unbox(cur.parent) === call)
    cur = cur.parent;
  const p = cur.parent;
  const foreign = (name: ts.Node) =>
    ts.isIdentifier(name) && !["then", "catch", "finally"].includes(name.text);
  return ts.isPropertyAccessExpression(p)
    ? foreign(p.name)
    : ts.isVariableDeclaration(p) &&
        ts.isObjectBindingPattern(p.name) &&
        p.name.elements.some(
          (e) => !e.dotDotDotToken && foreign(e.propertyName ?? e.name),
        );
}
// load({ data }) has nothing to wait for when the options hold the data.
function setsField(
  lang: Language,
  arg: ts.Expression | undefined,
  names: readonly string[],
): boolean | undefined {
  if (!arg) return false;
  if (ts.isSpreadElement(arg)) return undefined;
  const e = unbox(arg);
  let open = false;
  if (ts.isObjectLiteralExpression(e))
    for (const prop of e.properties) {
      if (ts.isSpreadAssignment(prop)) {
        const inner = setsField(lang, prop.expression, names);
        if (inner) return true;
        if (inner === undefined) open = true;
      } else if (prop.name && ts.isComputedPropertyName(prop.name)) open = true;
      else if (
        prop.name &&
        !ts.isPrivateIdentifier(prop.name) &&
        names.includes(prop.name.text)
      ) {
        if (!ts.isPropertyAssignment(prop)) return true;
        const v = lang.value(prop.initializer);
        if (v !== null && v !== undefined) return true;
      }
    }
  else {
    const v = lang.value(e);
    if (v instanceof Fields) {
      if (names.some((name) => v.has(name))) return true;
      open = !!v.opaque;
    } else open = v instanceof Failure;
  }
  return open ? undefined : false;
}
function isLastArgCallback(
  lang: Language,
  call: ts.CallExpression,
): boolean | undefined {
  if (call.arguments.length === 0) return false;
  const last = call.arguments[call.arguments.length - 1];
  if (ts.isSpreadElement(last)) return undefined;
  const u = unbox(last);
  if (ts.isArrowFunction(u) || ts.isFunctionExpression(u)) return true;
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
    return false;
  if (ts.isIdentifier(u)) {
    const d = lang.declaration(u);
    if (
      d &&
      ts.isVariableDeclaration(d) &&
      d.initializer &&
      ts.isVariableDeclarationList(d.parent) &&
      d.parent.flags & ts.NodeFlags.Const &&
      ts.isNewExpression(unbox(d.initializer))
    )
      return false;
  }
  const v = lang.value(u);
  if (v instanceof Failure) return undefined;
  if (v instanceof Closure) return true;
  if (
    v &&
    typeof v === "object" &&
    "kind" in v &&
    (ts.isFunctionDeclaration(v) ||
      ts.isFunctionExpression(v) ||
      ts.isArrowFunction(v) ||
      ts.isMethodDeclaration(v))
  )
    return true;
  if (
    v === undefined ||
    v === null ||
    typeof v !== "object" ||
    Array.isArray(v) ||
    v instanceof Fields
  )
    return false;
  return undefined;
}

export {
  isUnhandledCallStatement,
  continuesStoredChain,
  readsPromise,
  setsField,
  isLastArgCallback,
};
