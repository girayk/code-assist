import ts from "typescript";
import { Failure, Language, type Place, place, unbox } from "./language";
import { isDirectMainGuard } from "./receivers";
import type { ArgumentContract } from "./fields-argument";

const isChoice = (n: ts.BinaryExpression) =>
  n.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken ||
  n.operatorToken.kind === ts.SyntaxKind.BarBarToken ||
  n.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken;
// The opposite of unbox: parentheses and type assertions around a value.
function outsideWrappers(node: ts.Node): ts.Node {
  let outer = node;
  while (
    ts.isExpression(outer.parent) &&
    !ts.isCallExpression(outer.parent) &&
    unbox(outer.parent) === unbox(outer as ts.Expression)
  )
    outer = outer.parent;
  return outer;
}
function unwrapExpressionParent(node: ts.Node): ts.Node {
  let cur = node;
  while (cur.parent) {
    const p = cur.parent;
    if (
      ts.isAwaitExpression(p) ||
      ts.isVoidExpression(p) ||
      ts.isParenthesizedExpression(p) ||
      ts.isAsExpression(p) ||
      ts.isSatisfiesExpression(p) ||
      ts.isNonNullExpression(p) ||
      ts.isTypeAssertionExpression(p) ||
      ts.isPropertyAssignment(p) ||
      ts.isSpreadAssignment(p) ||
      ts.isSpreadElement(p) ||
      ts.isObjectLiteralExpression(p) ||
      ts.isArrayLiteralExpression(p) ||
      (ts.isConditionalExpression(p) && cur !== p.condition) ||
      (ts.isBinaryExpression(p) && cur === p.right && isChoice(p)) ||
      (ts.isPropertyAccessExpression(p) && !ts.isOptionalChain(p)) ||
      (ts.isCallExpression(p) && !ts.isOptionalChain(p)) ||
      ts.isNewExpression(p)
    ) {
      cur = p;
      continue;
    }
    break;
  }
  return cur;
}

// The variables and members that a node reads, also through constants.
// Undefined stands for a name of the environment, such as window.
function readNames(lang: Language, node: ts.Node) {
  const names = new Set<ts.Declaration | undefined>();
  const visit = (n: ts.Node): void => {
    lang.tick();
    if (ts.isPropertyAccessExpression(n)) {
      const member = lang.declaration(n);
      if (member) names.add(member);
      visit(n.expression);
    } else if (ts.isPropertyAssignment(n)) visit(n.initializer);
    else if (ts.isIdentifier(n)) {
      let d = lang.declaration(n) ?? lang.valueSymbol(n)?.declarations?.[0];
      while (d && ts.isBindingElement(d)) {
        names.add(d);
        d = d.parent.parent;
      }
      if (names.has(d) || n.text === "undefined") return;
      names.add(d);
      if (
        d &&
        ts.isVariableDeclaration(d) &&
        d.initializer &&
        !ts.isFunctionLike(unbox(d.initializer))
      )
        visit(d.initializer);
    } else ts.forEachChild(n, visit);
  };
  visit(node);
  return names;
}
// A call in a branch fails whenever the branch runs. The condition only matters
// when it is about the call itself or the environment, or is always the same.
function decidesCall(
  lang: Language,
  condition: ts.Expression,
  node: ts.CallExpression | ts.NewExpression,
) {
  if (!(lang.value(condition) instanceof Failure)) return true;
  const used = readNames(lang, node);
  return [...readNames(lang, condition)].some((d) => !d || used.has(d));
}
// Returns the condition that decides whether the call runs, or the decorator.
function insideBranchOrDecorator(
  lang: Language,
  node: ts.CallExpression | ts.NewExpression,
): ts.Node | undefined {
  let cur: ts.Node | undefined = node;
  while (cur?.parent) {
    const p: ts.Node = cur.parent;
    if (ts.isDecorator(p)) return p;
    if (ts.isIfStatement(p)) {
      const cond = unbox(p.expression);
      const guaranteed =
        (cond.kind === ts.SyntaxKind.TrueKeyword && p.thenStatement === cur) ||
        (cond.kind === ts.SyntaxKind.FalseKeyword && p.elseStatement === cur) ||
        (ts.isSourceFile(p.parent) &&
          !p.elseStatement &&
          p.thenStatement === cur &&
          isDirectMainGuard(cond));
      if (!guaranteed && cur !== cond && decidesCall(lang, cond, node))
        return cond;
    }
    if (
      ts.isConditionalExpression(p) &&
      cur !== p.condition &&
      decidesCall(lang, p.condition, node)
    )
      return p.condition;
    if (
      ts.isBinaryExpression(p) &&
      p.right === cur &&
      isChoice(p) &&
      decidesCall(lang, p.left, node)
    )
      return p.left;
    cur = p;
  }
}

function isEvaluableCall(
  lang: Language,
  node: ts.CallExpression | ts.NewExpression,
): boolean {
  if (ts.isCallExpression(node) && ts.isOptionalChain(node)) return false;
  const decider = insideBranchOrDecorator(lang, node);
  if (decider) {
    if (!ts.isDecorator(decider)) lang.deciders.set(node, decider);
    return false;
  }
  const wrapped = unwrapExpressionParent(node);
  const parent = wrapped.parent;
  if (!parent) return false;
  return (
    ts.isExpressionStatement(parent) ||
    (ts.isVariableDeclaration(parent) && parent.initializer === wrapped) ||
    ts.isReturnStatement(parent) ||
    ts.isThrowStatement(parent) ||
    (ts.isArrowFunction(parent) && parent.body === wrapped) ||
    ts.isExportAssignment(parent) ||
    (ts.isBinaryExpression(parent) &&
      parent.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      parent.right === wrapped) ||
    (ts.isPropertyDeclaration(parent) && parent.initializer === wrapped)
  );
}

// The project can define the called member on a subclass or a prototype.
const projectMember = (lang: Language, callee: ts.Expression) =>
  ts.isPropertyAccessExpression(callee) &&
  lang.prototypeWrites.has(callee.name.text);
// A write to the instance may replace the called member.
export function receiverModified(lang: Language, expr: ts.Expression): boolean {
  let n = unbox(expr);
  for (let i = 0; i < 16; i++) {
    lang.tick();
    let d = lang.declaration(n);
    if (d && ts.isBindingElement(d)) {
      while (ts.isBindingElement(d)) {
        if (lang.modified(d)) return true;
        d = d.parent.parent;
      }
    }
    if (d && ts.isExportAssignment(d)) {
      n = unbox(d.expression);
      continue;
    }
    if (d && (ts.isVariableDeclaration(d) || ts.isPropertyDeclaration(d))) {
      const init = d.initializer && unbox(d.initializer);
      if (lang.modified(d) && !lang.onlyStored.has(d)) return true;
      if (!init) return false;
      n = init;
    } else if (ts.isPropertyAccessExpression(n)) n = unbox(n.expression);
    else if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression))
      n = unbox(n.expression.expression);
    else return false;
  }
  return false;
}

// What keeps a call open besides its values. Without this, the report would
// blame an argument that can be read.
function callCause(
  lang: Language,
  origin: string,
  guarded: boolean,
  calls: readonly ts.Node[],
): { reason: string; at?: Place } | undefined {
  if (guarded)
    return { reason: "A compatibility check guards " + origin };
  for (const call of calls) {
    const decider = lang.deciders.get(call);
    if (decider)
      return {
        reason: "A condition decides whether " + origin + " runs",
        at: place(decider),
      };
  }
}
function applicationSite(
  lang: Language,
  node: ts.Node,
  within: ArgumentContract["within"],
) {
  if (ts.isDecorator(node)) {
    const owner = node.parent;
    const cls = ts.isClassDeclaration(owner)
      ? owner
      : ts.isParameter(owner)
        ? owner.parent.parent
        : owner.parent;
    return ts.isClassDeclaration(cls) && ts.isSourceFile(cls.parent);
  }
  if (!ts.isCallExpression(node) && !ts.isNewExpression(node)) return false;
  const parent = node.parent;
  if (ts.isCallExpression(node) && ts.isOptionalChain(node)) return false;
  if (
    ts.isExpressionWithTypeArguments(parent) &&
    ts.isHeritageClause(parent.parent) &&
    parent.parent.token === ts.SyntaxKind.ExtendsKeyword &&
    ts.isClassDeclaration(parent.parent.parent) &&
    ts.isSourceFile(parent.parent.parent.parent)
  )
    return true;
  if (
    ts.isNewExpression(node) &&
    ts.isCallExpression(parent) &&
    !ts.isOptionalChain(parent) &&
    parent.arguments.some((arg) => arg === node) &&
    ts.isDecorator(parent.parent)
  ) {
    const parameter = parent.parent.parent;
    return (
      ts.isParameter(parameter) &&
      ts.isMethodDeclaration(parameter.parent) &&
      !!parameter.parent.body &&
      ts.isClassDeclaration(parameter.parent.parent) &&
      ts.isSourceFile(parameter.parent.parent.parent)
    );
  }
  if (isEvaluableCall(lang, node)) return true;
  const list = outsideWrappers(node).parent;
  if (!within || !ts.isArrayLiteralExpression(list)) return false;
  const field = outsideWrappers(list).parent;
  if (
    !ts.isPropertyAssignment(field) ||
    !(ts.isIdentifier(field.name) || ts.isStringLiteralLike(field.name)) ||
    field.name.text !== within.field
  )
    return false;
  const call = outsideWrappers(field.parent).parent;
  if (
    !ts.isCallExpression(call) ||
    !ts.isDecorator(call.parent) ||
    !ts.isClassDeclaration(call.parent.parent) ||
    !ts.isSourceFile(call.parent.parent.parent)
  )
    return false;
  return lang.decorator(call.parent.parent, within.decorator) === call;
}
function chainedSite(node: ts.Node, chain: string[]) {
  for (const method of chain) {
    const access: ts.Node = node.parent;
    if (
      !ts.isPropertyAccessExpression(access) ||
      access.expression !== node ||
      access.name.text !== method ||
      !ts.isCallExpression(access.parent) ||
      access.parent.expression !== access ||
      ts.isOptionalChain(access.parent)
    )
      return;
    node = access.parent;
  }
  return node;
}
// Is the call written in an argument of one of these functions?
function isInside(
  lang: Language,
  node: ts.Node,
  names: NonNullable<ArgumentContract["notInside"]>,
): boolean {
  for (
    let n = node;
    n.parent && !ts.isStatement(n) && !ts.isFunctionLike(n);
    n = n.parent
  ) {
    const call = n.parent;
    if (!ts.isCallExpression(call) || call.expression === n) continue;
    const origin = lang.origin(call.expression);
    if (names.some((x) => origin === x.from + "#" + x.name)) return true;
  }
  return false;
}

export {
  isEvaluableCall,
  projectMember,
  callCause,
  applicationSite,
  chainedSite,
  isInside,
};
