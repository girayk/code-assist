import ts from "typescript";
import { Language, unbox } from "../language";

type Origin = { from: string; name: string };

function matchesCall(lang: Language, callee: ts.Expression, target: Origin): boolean {
  const expr = unbox(callee);
  const dot = target.name.indexOf(".");
  if (dot === -1) {
    return lang.origin(expr) === `${target.from}#${target.name}`;
  }
  const base = target.name.slice(0, dot);
  const member = target.name.slice(dot + 1);
  return (
    ts.isPropertyAccessExpression(expr) &&
    expr.name.text === member &&
    lang.origin(unbox(expr.expression)) === `${target.from}#${base}`
  );
}

function unwrapConstExpr(lang: Language, node: ts.Expression): ts.Expression {
  let cur = unbox(node);
  for (let i = 0; i < 16 && ts.isIdentifier(cur); i++) {
    const decl = lang.declaration(cur);
    if (
      !decl ||
      !ts.isVariableDeclaration(decl) ||
      !decl.initializer ||
      !(decl.parent.flags & ts.NodeFlags.Const) ||
      lang.modified(decl)
    )
      break;
    cur = unbox(decl.initializer);
  }
  return cur;
}

function unwrapImportExpr(
  lang: Language,
  raw: ts.Expression,
  deferred?: Origin,
): ts.Expression {
  let cur = raw;
  for (let i = 0; i < 8; i++) {
    cur = unwrapConstExpr(lang, cur);
    if (ts.isAwaitExpression(cur)) {
      cur = cur.expression;
      continue;
    }
    if (
      deferred &&
      ts.isCallExpression(cur) &&
      !ts.isOptionalChain(cur) &&
      matchesCall(lang, cur.expression, deferred) &&
      cur.arguments.length >= 1
    ) {
      const fn = unbox(cur.arguments[0]);
      if (ts.isArrowFunction(fn) && !ts.isBlock(fn.body)) {
        cur = fn.body;
        continue;
      }
      if (
        (ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)) &&
        ts.isBlock(fn.body) &&
        fn.body.statements.length === 1 &&
        ts.isReturnStatement(fn.body.statements[0]) &&
        fn.body.statements[0].expression
      ) {
        cur = fn.body.statements[0].expression;
        continue;
      }
    }
    break;
  }
  return cur;
}

function readMetadataArray(
  lang: Language,
  metaObj: ts.Expression,
  field: string,
): { present: boolean; elements?: ts.Expression[]; open: boolean } {
  const unwrapped = unwrapConstExpr(lang, metaObj);
  if (!ts.isObjectLiteralExpression(unwrapped))
    return { present: false, open: true };
  if (unwrapped.properties.some(ts.isSpreadAssignment))
    return { present: false, open: true };
  const prop = unwrapped.properties.find(
    (p): p is ts.PropertyAssignment | ts.ShorthandPropertyAssignment =>
      (ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) &&
      (ts.isIdentifier(p.name) || ts.isStringLiteralLike(p.name)) &&
      p.name.text === field,
  );
  if (!prop) return { present: false, open: false };
  const initExpr = ts.isPropertyAssignment(prop)
    ? unwrapConstExpr(lang, prop.initializer)
    : unwrapConstExpr(lang, prop.name);
  if (!ts.isArrayLiteralExpression(initExpr))
    return { present: true, open: true };
  if (
    initExpr.elements.some(
      (e) => ts.isSpreadElement(e) || ts.isOmittedExpression(e),
    )
  )
    return { present: true, open: true };
  return { present: true, elements: [...initExpr.elements], open: false };
}

export { matchesCall, unwrapConstExpr, unwrapImportExpr, readMetadataArray };
