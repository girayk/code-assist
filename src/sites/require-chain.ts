import ts from "typescript";
import { Language, unbox } from "../language";

function walkFluentChain(
  start: ts.Node,
  mustCall: readonly string[],
): { end: ts.Node; matched: boolean; invokedPromiseMethod: boolean } {
  let cur: ts.Node = start;
  let invokedPromiseMethod = false;
  while (cur.parent) {
    const p = cur.parent;
    if (
      ts.isParenthesizedExpression(p) ||
      ts.isAsExpression(p) ||
      ts.isSatisfiesExpression(p) ||
      ts.isNonNullExpression(p) ||
      ts.isTypeAssertionExpression(p)
    ) {
      cur = p;
      continue;
    }
    if (
      ts.isPropertyAccessExpression(p) &&
      p.expression === cur &&
      !ts.isOptionalChain(p) &&
      ts.isCallExpression(p.parent) &&
      p.parent.expression === p
    ) {
      const name = p.name.text;
      if (mustCall.includes(name))
        return { end: p.parent, matched: true, invokedPromiseMethod };
      if (name === "then" || name === "catch" || name === "finally")
        invokedPromiseMethod = true;
      cur = p.parent;
      continue;
    }
    break;
  }
  return { end: cur, matched: false, invokedPromiseMethod };
}

function enclosingBlock(node: ts.Node): ts.Node | undefined {
  let cur: ts.Node | undefined = node.parent;
  while (cur) {
    if (
      ts.isBlock(cur) ||
      ts.isSourceFile(cur) ||
      ts.isModuleBlock(cur) ||
      ts.isCaseClause(cur) ||
      ts.isDefaultClause(cur)
    )
      return cur;
    cur = cur.parent;
  }
  return undefined;
}

function evaluateRequireChain(
  lang: Language,
  callNode: ts.CallExpression,
  mustCall: readonly string[],
  awaitedResult = false,
): boolean | undefined {
  const inline = walkFluentChain(callNode, mustCall);
  if (inline.matched) return true;
  // connect().then((c) => c.release()): the callback gets the awaited value.
  const then = callNode.parent;
  if (
    awaitedResult &&
    ts.isPropertyAccessExpression(then) &&
    then.expression === callNode &&
    then.name.text === "then" &&
    ts.isCallExpression(then.parent) &&
    then.parent.expression === then
  ) {
    const fn = then.parent.arguments[0] && unbox(then.parent.arguments[0]);
    if (!fn || !(ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)))
      return undefined;
    const [param] = fn.parameters;
    if (!param) return false;
    return ts.isIdentifier(param.name) && fn.body
      ? callsOneOf(lang, param, fn.body, mustCall)
      : undefined;
  }
  let end = inline.end;
  let parent = end.parent;
  if (!parent) return undefined;
  if (awaitedResult && ts.isAwaitExpression(parent)) {
    end = parent;
    parent = end.parent;
    if (!parent) return undefined;
  }
  if (
    (ts.isExpressionStatement(parent) && parent.expression === end) ||
    ts.isAwaitExpression(parent) ||
    ts.isVoidExpression(parent) ||
    inline.invokedPromiseMethod
  )
    return false;
  if (
    ts.isVariableDeclaration(parent) &&
    parent.initializer === end &&
    ts.isIdentifier(parent.name)
  ) {
    const decl = parent;
    const stmt = decl.parent?.parent;
    if (
      stmt &&
      ts.isVariableStatement(stmt) &&
      stmt.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
    )
      return undefined;
    const scope = enclosingBlock(decl);
    if (!scope) return undefined;
    return callsOneOf(lang, decl, scope, mustCall);
  }
  return undefined;
}

// Is one of the methods called on the variable? undefined: another place gets it.
function callsOneOf(
  lang: Language,
  decl: ts.VariableDeclaration | ts.ParameterDeclaration,
  scope: ts.Node,
  mustCall: readonly string[],
): boolean | undefined {
  let foundMustCall = false;
  let escaped = false;
  const visit = (n: ts.Node) => {
    if (foundMustCall) return;
    lang.tick();
    if (n.end <= decl.end) return;
    if (ts.isIdentifier(n) && lang.declaration(n) === decl) {
      const np = n.parent;
      if (
        np &&
        ((ts.isPropertyAccessExpression(np) && np.name === n) ||
          (ts.isPropertyAssignment(np) && np.name === n))
      )
        return;
      if (
        np &&
        ts.isBinaryExpression(np) &&
        np.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
        np.left === n
      )
        return;
      const chained = walkFluentChain(n, mustCall);
      if (chained.matched) {
        foundMustCall = true;
        return;
      }
      const cp = chained.end.parent;
      if (
        cp &&
        ((ts.isExpressionStatement(cp) && cp.expression === chained.end) ||
          ts.isVoidExpression(cp) ||
          ts.isAwaitExpression(cp) ||
          (ts.isBinaryExpression(cp) &&
            cp.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
            cp.right === chained.end &&
            ts.isIdentifier(cp.left) &&
            lang.declaration(cp.left) === decl))
      )
        return;
      escaped = true;
      return;
    }
    ts.forEachChild(n, visit);
  };
  if (ts.isExpression(scope)) visit(scope);
  else ts.forEachChild(scope, visit);
  if (foundMustCall) return true;
  if (escaped) return undefined;
  return false;
}

export { evaluateRequireChain };
