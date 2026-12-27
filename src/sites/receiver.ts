import ts from "typescript";
import { Language, unbox } from "../language";
import { receiverModified } from "../fields";

type ReceiverInfo = {
  via: string;
  origin?: string;
  doubt?: string;
  base?: string;
  path?: string[];
  steps?: string[];
  callbackMethod?: string;
  callbackParam?: number;
  callbackArity?: number;
};
function destructuredSource(
  d: ts.BindingElement,
): { init: ts.Expression | ts.ParameterDeclaration; path: string[] } | undefined {
  const path: string[] = [];
  let cur: ts.BindingElement = d;
  for (let i = 0; i < 8; i++) {
    if (cur.dotDotDotToken || cur.initializer) return;
    const keyNode = cur.propertyName ?? cur.name;
    const key =
      ts.isIdentifier(keyNode) || ts.isStringLiteral(keyNode)
        ? keyNode.text
        : undefined;
    if (!key) return;
    path.unshift(key);
    if (!ts.isObjectBindingPattern(cur.parent)) return;
    const owner = cur.parent.parent;
    if (ts.isVariableDeclaration(owner)) {
      if (!owner.initializer || !(owner.parent.flags & ts.NodeFlags.Const))
        return;
      return { init: owner.initializer, path };
    }
    if (ts.isParameter(owner))
      return owner.initializer ? undefined : { init: owner, path };
    if (ts.isBindingElement(owner)) {
      cur = owner;
      continue;
    }
    return;
  }
}
// What require() returns has the members of the default export and those of a
// namespace import. Rules may name either.
const REQUIRED = "require";
function callOrigin(
  lang: Language,
  expr: ts.Expression,
  depth = 0,
): string | undefined {
  if (depth > 4) return;
  const e = unbox(expr);
  const direct = lang.origin(e);
  if (direct?.endsWith("#default") && lang.required(e))
    return direct.replace(/default$/, REQUIRED);
  if (direct) return direct;
  if (ts.isPropertyAccessExpression(e) && !ts.isOptionalChain(e)) {
    const base = callOrigin(lang, e.expression, depth + 1);
    if (base) return base + "." + e.name.text;
  }
}

function isGlobalCacheAccess(
  lang: Language,
  expr: ts.Expression,
  depth = 0,
): boolean {
  if (depth > 6) return false;
  const u = unbox(expr);
  if (ts.isPropertyAccessExpression(u) || ts.isElementAccessExpression(u)) {
    const base = unbox(u.expression);
    if (
      ts.isIdentifier(base) &&
      (base.text === "globalThis" || base.text === "global") &&
      !lang.declaration(base)
    )
      return true;
    return isGlobalCacheAccess(lang, base, depth + 1);
  }
  if (ts.isIdentifier(u)) {
    const d = lang.declaration(u);
    if (
      d &&
      ts.isVariableDeclaration(d) &&
      d.initializer &&
      d.parent.flags & ts.NodeFlags.Const
    ) {
      const init = unbox(d.initializer);
      if (
        ts.isIdentifier(init) &&
        (init.text === "globalThis" || init.text === "global") &&
        !lang.declaration(init)
      )
        return true;
      return isGlobalCacheAccess(lang, init, depth + 1);
    }
  }
  return false;
}

// Other code decides which object arrives. Only its direct uses are checked.
const supplied = (r: ReceiverInfo) =>
  r.via === "annotation" || r.via === "injection";

function helperReturnReceiver(
  lang: Language,
  call: ts.CallExpression,
  depth: number,
): ReceiverInfo | undefined {
  const callee = unbox(call.expression);
  let fn:
    | ts.FunctionDeclaration
    | ts.ArrowFunction
    | ts.FunctionExpression
    | undefined;
  if (ts.isArrowFunction(callee) || ts.isFunctionExpression(callee)) {
    fn = callee;
  } else {
    const d = lang.declaration(callee);
    if (!d || lang.modified(d)) return;
    if (ts.isFunctionDeclaration(d)) fn = d;
    else if (
      ts.isVariableDeclaration(d) &&
      d.initializer &&
      d.parent.flags & ts.NodeFlags.Const
    ) {
      const init = unbox(d.initializer);
      if (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) fn = init;
    } else if (ts.isExportAssignment(d) && !d.isExportEquals) {
      const init = unbox(d.expression);
      if (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) fn = init;
    }
  }
  if (!fn || !fn.body || fn.asteriskToken) return;
  if (fn.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword)) {
    let parent = call.parent;
    while (ts.isExpression(parent) && unbox(parent) === call)
      parent = parent.parent;
    if (!ts.isAwaitExpression(parent)) return;
  }
  const returned = (expr: ts.Expression) => {
    const r = receiver(lang, expr, depth + 1);
    if (r?.origin && !supplied(r) && !receiverModified(lang, expr)) return r;
  };
  if (!ts.isBlock(fn.body)) return returned(fn.body);
  const returns: ts.ReturnStatement[] = [];
  const walk = (node: ts.Node) => {
    if (
      ts.isFunctionLike(node) ||
      ts.isClassLike(node) ||
      ts.isModuleDeclaration(node)
    )
      return;
    if (ts.isReturnStatement(node)) {
      returns.push(node);
      return;
    }
    ts.forEachChild(node, walk);
  };
  for (const st of fn.body.statements) walk(st);
  if (!returns.length) return;
  let agreed: ReceiverInfo | undefined;
  for (const ret of returns) {
    if (!ret.expression) return;
    const r = returned(ret.expression);
    if (!r) return;
    if (!agreed) {
      agreed = r;
    } else if (
      agreed.origin !== r.origin ||
      (agreed.path ?? []).join(".") !== (r.path ?? []).join(".") ||
      (agreed.steps ?? []).join(".") !== (r.steps ?? []).join(".")
    ) {
      return;
    }
  }
  return agreed;
}

// The parameter of a function that is passed to the package.
function callbackReceiver(
  lang: Language,
  d: ts.ParameterDeclaration,
  depth: number,
): ReceiverInfo | undefined {
  if (!ts.isArrowFunction(d.parent) && !ts.isFunctionExpression(d.parent)) return;
  const fn = d.parent;
  const paramIndex = fn.parameters.indexOf(d);
  let wrap: ts.Node = fn;
  while (
    wrap.parent &&
    (ts.isParenthesizedExpression(wrap.parent) ||
      ts.isAsExpression(wrap.parent) ||
      ts.isSatisfiesExpression(wrap.parent) ||
      ts.isTypeAssertionExpression(wrap.parent))
  )
    wrap = wrap.parent;
  if (
    wrap.parent &&
    ts.isCallExpression(wrap.parent) &&
    !ts.isOptionalChain(wrap.parent) &&
    wrap.parent.arguments.some((a) => a === wrap)
  ) {
    const outer = wrap.parent;
    const oe = unbox(outer.expression);
    const direct = callOrigin(lang, oe);
    if (direct) {
      return {
        via: "callback",
        origin: direct,
        callbackParam: paramIndex,
        callbackArity: fn.parameters.length,
      };
    }
    if (ts.isPropertyAccessExpression(oe) && !ts.isOptionalChain(oe)) {
      const outerRec = receiver(lang, oe.expression, depth + 1);
      // The parameter of a callback has its own events, and so does a
      // member of the object. Only the member name tells them apart.
      if (
        outerRec?.origin &&
        !supplied(outerRec) &&
        outerRec.via !== "callback"
      ) {
        return {
          via: "callback",
          origin: outerRec.base ?? outerRec.origin,
          callbackMethod: [...(outerRec.path ?? []), oe.name.text].join("."),
          callbackParam: paramIndex,
          callbackArity: fn.parameters.length,
          steps: outerRec.steps,
        };
      }
    }
  }
}
// A type annotation describes a candidate receiver. It cannot authorize a finding.
function receiver(
  lang: Language,
  node: ts.Expression,
  depth = 0,
): ReceiverInfo | undefined {
  if (depth > 12) return;
  lang.tick();
  const n = unbox(node);
  if (ts.isAwaitExpression(n)) return receiver(lang, n.expression, depth + 1);
  if (
    ts.isBinaryExpression(n) &&
    (n.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken ||
      n.operatorToken.kind === ts.SyntaxKind.BarBarToken)
  ) {
    const right = receiver(lang, n.right, depth + 1);
    if (right?.origin && right.via !== "annotation") {
      const left = receiver(lang, n.left, depth + 1);
      const same =
        left?.origin === right.origin &&
        (left.path ?? []).join(".") === (right.path ?? []).join(".") &&
        (left.steps ?? []).join(".") === (right.steps ?? []).join(".");
      if (isGlobalCacheAccess(lang, n.left)) {
        if (!left || same) return right;
      } else if (same) return left.via === "annotation" ? left : right;
    }
  }
  if (ts.isNewExpression(n))
    return { via: "construction", origin: callOrigin(lang, n.expression) };
  if (ts.isPropertyAccessExpression(n) && !ts.isOptionalChain(n)) {
    const inner = receiver(lang, n.expression, depth + 1);
    if (inner?.origin) {
      return {
        ...inner,
        path: [...(inner.path ?? []), n.name.text],
      };
    }
  }
  if (ts.isCallExpression(n) && !ts.isOptionalChain(n)) {
    const callee = unbox(n.expression);
    const direct = callOrigin(lang, callee);
    if (direct) return { via: "result", origin: direct };
    if (ts.isPropertyAccessExpression(callee)) {
      const inner = receiver(lang, callee.expression, depth + 1);
      if (inner?.origin) {
        const step = inner.path?.length
          ? [...inner.path, callee.name.text].join(".")
          : callee.name.text;
        return {
          via: inner.via,
          doubt: inner.doubt,
          origin: inner.origin + "." + step,
          base: inner.base ?? inner.origin,
          steps: [...(inner.steps ?? []), step],
          callbackMethod: inner.callbackMethod,
          callbackParam: inner.callbackParam,
          callbackArity: inner.callbackArity,
        };
      }
    }
    const helper = helperReturnReceiver(lang, n, depth);
    if (helper) return helper;
  }
  const d = lang.declaration(n);
  if (d && ts.isExportAssignment(d) && !d.isExportEquals)
    return receiver(lang, d.expression, depth + 1);
  if (d && ts.isBindingElement(d)) {
    const src = destructuredSource(d);
    if (src) {
      const inner = ts.isParameter(src.init)
        ? callbackReceiver(lang, src.init, depth)
        : receiver(lang, src.init, depth + 1);
      if (inner?.origin) {
        return {
          ...inner,
          path: [...(inner.path ?? []), ...src.path],
        };
      }
    }
  }
  if (
    d &&
    (ts.isParameter(d) ||
      ts.isPropertyDeclaration(d) ||
      ts.isVariableDeclaration(d))
  ) {
    const given = ts.isParameter(d) && callbackReceiver(lang, d, depth);
    if (given) return given;
    if (
      ts.isVariableDeclaration(d) &&
      d.initializer &&
      d.parent.flags & ts.NodeFlags.Const
    ) {
      const initRec = receiver(lang, d.initializer, depth + 1);
      if (initRec?.origin) return initRec;
    }
    // A subclass can override any other field and a decorator can replace it.
    if (
      ts.isPropertyDeclaration(d) &&
      d.initializer &&
      d.modifiers?.some((m) => m.kind === ts.SyntaxKind.ReadonlyKeyword) &&
      d.modifiers.some((m) => m.kind === ts.SyntaxKind.PrivateKeyword) &&
      !ts.getDecorators(d)?.length &&
      !lang.modified(d)
    ) {
      const initRec = receiver(lang, d.initializer, depth + 1);
      if (initRec?.origin) return initRec;
    }
    const injected = lang.injected(d);
    if (injected)
      return { via: injected.doubt ? "annotation" : "injection", ...injected };
    if (d.type && ts.isTypeReferenceNode(d.type))
      return { via: "annotation", origin: lang.origin(d.type.typeName) };
  }
}

export { REQUIRED, callOrigin, receiver };
