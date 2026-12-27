import ts from "typescript";
import { Closure, Failure, Language, Value, unbox } from "../language";

type FunctionConstraints = {
  async?: boolean;
  minParams?: number;
  maxParams?: number;
};

type FunctionNode =
  | ts.ArrowFunction
  | ts.FunctionExpression
  | ts.FunctionDeclaration
  | ts.MethodDeclaration;

function resolveFunctionNode(
  lang: Language,
  v: Value,
  expr?: ts.Expression,
  depth = 0,
): FunctionNode | undefined {
  if (v instanceof Closure) return v.fn;
  if (
    v &&
    typeof v === "object" &&
    "kind" in v &&
    (ts.isFunctionDeclaration(v) ||
      ts.isFunctionExpression(v) ||
      ts.isArrowFunction(v) ||
      ts.isMethodDeclaration(v))
  )
    return v;
  if (!expr || depth > 6) return undefined;
  const u = unbox(expr);
  if (ts.isArrowFunction(u) || ts.isFunctionExpression(u)) return u;
  if (ts.isIdentifier(u)) {
    const d = lang.declaration(u);
    if (!d || lang.modified(d)) return undefined;
    if (ts.isFunctionDeclaration(d)) return d;
    if (
      ts.isVariableDeclaration(d) &&
      d.initializer &&
      d.parent.flags & ts.NodeFlags.Const
    )
      return resolveFunctionNode(
        lang,
        new Failure("follow"),
        d.initializer,
        depth + 1,
      );
  }
  return undefined;
}

// An overload signature does not describe the function that runs.
function implementation(
  lang: Language,
  fn: FunctionNode,
): FunctionNode | undefined {
  if (fn.body) return fn;
  if (!ts.isFunctionDeclaration(fn) || !fn.name) return undefined;
  return lang
    .valueSymbol(fn.name)
    ?.declarations?.find(
      (d): d is ts.FunctionDeclaration =>
        ts.isFunctionDeclaration(d) && Boolean(d.body),
    );
}

function returnsValue(fn: FunctionNode): boolean {
  if (!fn.body || !ts.isBlock(fn.body)) return true;
  const visit = (n: ts.Node): boolean =>
    ts.isReturnStatement(n)
      ? Boolean(n.expression)
      : !ts.isFunctionLike(n) && Boolean(ts.forEachChild(n, visit));
  return visit(fn.body);
}

function matchFunction(
  lang: Language,
  v: Value,
  expr: ts.Expression | undefined,
  spec: FunctionConstraints,
  allowClassWithoutConstraints: boolean,
): boolean | undefined {
  const hasConstraints =
    spec.async !== undefined ||
    spec.minParams !== undefined ||
    spec.maxParams !== undefined;
  const target = resolveFunctionNode(lang, v, expr);
  if (!hasConstraints) {
    if (target) return true;
    if (
      allowClassWithoutConstraints &&
      v &&
      typeof v === "object" &&
      "kind" in v &&
      ts.isClassDeclaration(v)
    )
      return true;
    if (v instanceof Failure) return undefined;
    if (typeof v !== "object" || v === null || !("kind" in v)) return false;
    return undefined;
  }
  if (
    !(v instanceof Failure) &&
    !(v instanceof Closure) &&
    (typeof v !== "object" || v === null || !("kind" in v))
  )
    return false;
  const fn = target && implementation(lang, target);
  if (!fn) return undefined;
  if (spec.async !== undefined) {
    const isAsync = Boolean(
      ts.canHaveModifiers(fn) &&
        ts
          .getModifiers(fn)
          ?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword),
    );
    if (isAsync !== spec.async) {
      // A plain function may still return a promise.
      if (spec.async && returnsValue(fn)) return undefined;
      return false;
    }
  }
  if (spec.minParams !== undefined || spec.maxParams !== undefined) {
    const params = fn.parameters.filter(
      (p) => !(ts.isIdentifier(p.name) && p.name.text === "this"),
    );
    let runtimeLength = 0;
    let sawStop = false;
    let totalNonRest = 0;
    let hasRest = false;
    for (const p of params) {
      if (p.dotDotDotToken) {
        hasRest = true;
        sawStop = true;
        continue;
      }
      totalNonRest++;
      if (!sawStop) {
        if (p.initializer || p.questionToken) sawStop = true;
        else runtimeLength++;
      }
    }
    if (spec.minParams !== undefined && runtimeLength < spec.minParams) {
      if (!hasRest && totalNonRest < spec.minParams) return false;
      return undefined;
    }
    if (spec.maxParams !== undefined) {
      if (runtimeLength > spec.maxParams) return false;
      if (hasRest || totalNonRest > spec.maxParams) return undefined;
    }
  }
  return true;
}

export { matchFunction };
