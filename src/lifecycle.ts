import ts from "typescript";
import { builtinName } from "./fields";
import { Language, unbox } from "./language";

// Where an instance can stand before a call: `undefined` means still usable, a
// call means that call ended it. An empty state is unreachable.
export type State = ReadonlySet<ts.CallExpression | undefined>;
export type LifecycleCalls = {
  terminals: Set<ts.CallExpression>;
  resets: Set<ts.CallExpression>;
  tracked: Set<ts.CallExpression>;
};
type Jump = "throw" | "return" | "break" | "continue";
type Exit =
  | { kind: "try"; thrown: State }
  | {
      kind: "finally";
      pending: Map<string, { how: Jump; label?: string; state: State }>;
    }
  | {
      kind: "target";
      label?: string;
      loop: boolean;
      plain: boolean;
      left: State;
      continued: State;
    };

const USABLE: State = new Set([undefined]);
const NEVER: State = new Set();
const join = (...states: State[]): State =>
  new Set(states.flatMap((s) => [...s]));
const relax = (s: State) => (s.size ? join(s, USABLE) : s);

// Follow `const` aliases so every name of one instance shares its declaration.
export function instanceDeclaration(
  lang: Language,
  expr: ts.Expression,
  depth = 0,
): ts.Declaration | undefined {
  const e = unbox(expr);
  const field =
    ts.isPropertyAccessExpression(e) &&
    !ts.isOptionalChain(e) &&
    e.expression.kind === ts.SyntaxKind.ThisKeyword;
  if (depth > 8 || (!ts.isIdentifier(e) && !field)) return undefined;
  const d = lang.declaration(e);
  if (!d || lang.modified(d)) return undefined;
  if (field)
    return ts.isPropertyDeclaration(d) &&
      d.modifiers?.some((m) => m.kind === ts.SyntaxKind.ReadonlyKeyword)
      ? d
      : undefined;
  if (!ts.isVariableDeclaration(d) || !(d.parent.flags & ts.NodeFlags.Const))
    return undefined;
  return (
    (d.initializer && instanceDeclaration(lang, d.initializer, depth + 1)) ?? d
  );
}

export function functionScope(node: ts.Node): ts.Node {
  let cur = node.parent;
  while (
    !ts.isFunctionLike(cur) &&
    !ts.isClassStaticBlockDeclaration(cur) &&
    !ts.isSourceFile(cur)
  )
    cur = cur.parent;
  return cur;
}

// Walk one function in execution order and keep every state that can reach each
// call. Other functions count only when the walk awaits them or they reset the
// instance. Member reads are assumed not to throw.
export function lifecycleStates(
  lang: Language,
  decl: ts.Declaration,
  scope: ts.Node,
  calls: LifecycleCalls,
  resettable: boolean,
): Map<ts.Node, State> {
  const states = new Map<ts.Node, State>();
  const exits: Exit[] = [];
  const resetElsewhere = [...calls.resets].some(
    (r) => functionScope(r) !== scope,
  );

  // The receiver call of a handle, or the handle itself when it is passed on.
  const isHandle = (n: ts.Node): n is ts.Expression =>
    (ts.isIdentifier(n) || ts.isPropertyAccessExpression(n)) &&
    instanceDeclaration(lang, n) === decl;
  const access = (handle: ts.Expression) => {
    let n: ts.Node = handle;
    while (ts.isExpression(n.parent) && unbox(n.parent) === handle)
      n = n.parent;
    return ts.isPropertyAccessExpression(n.parent) && n.parent.expression === n
      ? n.parent
      : undefined;
  };
  // `end().catch(…)` continues even when the call failed.
  const swallowed = (call: ts.CallExpression): boolean => {
    const next = access(call);
    if (!next || !ts.isCallExpression(next.parent)) return false;
    const { name, parent } = next;
    return (
      name.text === "catch" ||
      (name.text === "then" && parent.arguments.length > 1) ||
      swallowed(parent)
    );
  };
  // A condition that reads the instance can depend on whether it was ended.
  const asks = (n: ts.Node): boolean => {
    if (ts.isFunctionLike(n)) return false;
    if (isHandle(n)) {
      const call = access(n)?.parent;
      return !(call && ts.isCallExpression(call) && calls.tracked.has(call));
    }
    return Boolean(ts.forEachChild(n, asks));
  };
  const condition = (n: ts.Expression, s: State) => {
    const out = visit(n, s);
    return asks(n) ? relax(out) : out;
  };

  function leave(how: Jump, state: State, label?: string) {
    if (!state.size) return;
    for (let i = exits.length - 1; i >= 0; i--) {
      const exit = exits[i];
      if (exit.kind === "finally") {
        const key = how + ":" + (label ?? "");
        const prior = exit.pending.get(key)?.state ?? NEVER;
        exit.pending.set(key, { how, label, state: join(prior, state) });
        return;
      }
      if (exit.kind === "try") {
        if (how !== "throw") continue;
        exit.thrown = join(exit.thrown, state);
        return;
      }
      if (label ? exit.label !== label : !exit.plain) continue;
      if (how === "break") {
        exit.left = join(exit.left, state);
        return;
      }
      if (how === "continue" && exit.loop) {
        exit.continued = join(exit.continued, state);
        return;
      }
    }
  }

  function tryStatement(n: ts.TryStatement, s: State): State {
    const last: Exit = { kind: "finally", pending: new Map() };
    if (n.finallyBlock) exits.push(last);
    let out: State;
    if (n.catchClause) {
      const guard: Exit = { kind: "try", thrown: s };
      exits.push(guard);
      out = visit(n.tryBlock, s);
      exits.pop();
      out = join(out, visit(n.catchClause.block, guard.thrown));
    } else {
      leave("throw", s);
      out = visit(n.tryBlock, s);
    }
    if (!n.finallyBlock) return out;
    exits.pop();
    // Each origin state runs the block once, however many exits share it.
    const block = n.finallyBlock;
    const results = new Map<ts.CallExpression | undefined, State>();
    const finish = (state: State) =>
      join(
        ...[...state].map((from) => {
          const result = results.get(from) ?? visit(block, new Set([from]));
          results.set(from, result);
          return result;
        }),
      );
    for (const { how, label, state } of last.pending.values())
      leave(how, finish(state), label);
    return finish(out);
  }

  function loop(n: ts.IterationStatement, s: State, label?: string): State {
    const target: Exit = {
      kind: "target",
      label,
      loop: true,
      plain: true,
      left: NEVER,
      continued: NEVER,
    };
    let test: ts.Expression | undefined;
    if (ts.isForStatement(n)) {
      if (n.initializer) s = visit(n.initializer, s);
      test = n.condition;
    } else if (ts.isForInStatement(n) || ts.isForOfStatement(n))
      s = visit(n.expression, s);
    else test = (n as ts.WhileStatement | ts.DoStatement).expression;
    const each = ts.isForInStatement(n) || ts.isForOfStatement(n);
    const endless =
      !each && (!test || unbox(test).kind === ts.SyntaxKind.TrueKeyword);
    exits.push(target);
    let entry = s;
    let done = NEVER;
    const check = (cur: State) => {
      if (test) cur = condition(test, cur);
      if (ts.isForOfStatement(n) && n.awaitModifier) leave("throw", cur);
      if (!endless) done = join(done, cur);
      return cur;
    };
    for (let size = -1; size !== entry.size;) {
      size = entry.size;
      let cur = ts.isDoStatement(n) ? entry : check(entry);
      cur = join(visit(n.statement, cur), target.continued);
      if (ts.isForStatement(n) && n.incrementor)
        cur = visit(n.incrementor, cur);
      if (ts.isDoStatement(n)) cur = check(cur);
      entry = join(entry, cur);
    }
    exits.pop();
    return join(done, target.left);
  }

  function switchStatement(n: ts.SwitchStatement, s: State): State {
    let test = condition(n.expression, s);
    const target: Exit = {
      kind: "target",
      loop: false,
      plain: true,
      left: NEVER,
      continued: NEVER,
    };
    exits.push(target);
    let out = NEVER;
    for (const clause of n.caseBlock.clauses) {
      if (ts.isCaseClause(clause)) test = visit(clause.expression, test);
      out = join(out, test);
      for (const st of clause.statements) out = visit(st, out);
    }
    exits.pop();
    const exhaustive = n.caseBlock.clauses.some(ts.isDefaultClause);
    return join(out, exhaustive ? NEVER : test, target.left);
  }

  function invoke(
    n: ts.CallExpression | ts.NewExpression | ts.TaggedTemplateExpression,
    s: State,
  ): State {
    states.set(n, join(states.get(n) ?? NEVER, s));
    if (ts.isCallExpression(n)) {
      const callee = unbox(n.expression);
      if (ts.isPropertyAccessExpression(callee)) {
        const host = builtinName(lang, callee.expression);
        if (host === "process" && callee.name.text === "exit") return NEVER;
        if (host === "console") return s;
      }
    }
    // A call that throws did not complete, so its own effect does not apply.
    leave("throw", s);
    if (!ts.isCallExpression(n)) return s;
    if (calls.terminals.has(n))
      return new Set(resetElsewhere || swallowed(n) ? [n, undefined] : [n]);
    return calls.resets.has(n) ? USABLE : s;
  }

  const children = (n: ts.Node, s: State) => {
    ts.forEachChild(n, (child) => {
      s = visit(child, s);
    });
    return s;
  };

  function visit(n: ts.Node, s: State): State {
    lang.tick();
    if (
      !s.size ||
      ts.isFunctionLike(n) ||
      ts.isClassLike(n) ||
      ts.isTypeNode(n)
    )
      return s;
    // Whoever receives the instance may reset it.
    if (isHandle(n)) return resettable && !access(n) ? relax(s) : s;
    if (ts.isTryStatement(n)) return tryStatement(n, s);
    if (ts.isIterationStatement(n, false)) return loop(n, s);
    if (ts.isSwitchStatement(n)) return switchStatement(n, s);
    if (ts.isLabeledStatement(n)) {
      const label = n.label.text;
      if (ts.isIterationStatement(n.statement, false))
        return loop(n.statement, s, label);
      const target: Exit = {
        kind: "target",
        label,
        loop: false,
        plain: false,
        left: NEVER,
        continued: NEVER,
      };
      exits.push(target);
      const out = visit(n.statement, s);
      exits.pop();
      return join(out, target.left);
    }
    if (ts.isBreakOrContinueStatement(n)) {
      leave(ts.isBreakStatement(n) ? "break" : "continue", s, n.label?.text);
      return NEVER;
    }
    if (ts.isReturnStatement(n) || ts.isThrowStatement(n)) {
      const out = n.expression ? visit(n.expression, s) : s;
      leave(ts.isReturnStatement(n) ? "return" : "throw", out);
      return NEVER;
    }
    if (ts.isIfStatement(n)) {
      const cur = condition(n.expression, s);
      return join(
        visit(n.thenStatement, cur),
        n.elseStatement ? visit(n.elseStatement, cur) : cur,
      );
    }
    if (ts.isConditionalExpression(n)) {
      const cur = condition(n.condition, s);
      return join(visit(n.whenTrue, cur), visit(n.whenFalse, cur));
    }
    if (ts.isBinaryExpression(n)) {
      if (shortCircuits.has(n.operatorToken.kind)) {
        const cur = condition(n.left, s);
        return join(cur, visit(n.right, cur));
      }
      const out = children(n, s);
      // A default in an assignment pattern runs only when needed.
      return n.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
        (ts.isPropertyAssignment(n.parent) ||
          ts.isArrayLiteralExpression(n.parent))
        ? join(s, out)
        : out;
    }
    if (ts.isBindingElement(n) || ts.isShorthandPropertyAssignment(n))
      return join(s, children(n, s));
    if (ts.isVariableDeclaration(n)) {
      const out = children(n, s);
      return n === decl && out.size ? USABLE : out;
    }
    if (ts.isAwaitExpression(n) || ts.isYieldExpression(n)) {
      const out = children(n, s);
      const inner = n.expression && unbox(n.expression);
      if (!inner || !ts.isCallExpression(inner)) leave("throw", out);
      const nested = [...calls.terminals].filter(
        (t) => n.pos <= t.pos && t.end <= n.end && functionScope(t) !== scope,
      );
      return out.size ? join(out, new Set(nested)) : out;
    }
    if (
      ts.isCallExpression(n) ||
      ts.isPropertyAccessExpression(n) ||
      ts.isElementAccessExpression(n)
    ) {
      const base = visit(n.expression, s);
      let out = base;
      if (ts.isElementAccessExpression(n))
        out = visit(n.argumentExpression, out);
      if (ts.isCallExpression(n)) {
        for (const arg of n.arguments) out = visit(arg, out);
        if (out.size) out = invoke(n, out);
      }
      return ts.isOptionalChain(n) ? join(base, out) : out;
    }
    const out = children(n, s);
    return out.size &&
      (ts.isNewExpression(n) || ts.isTaggedTemplateExpression(n))
      ? invoke(n, out)
      : out;
  }

  const body = ts.isSourceFile(scope)
    ? scope
    : (scope as ts.FunctionLikeDeclaration).body;
  if (body) visit(body, USABLE);
  return states;
}

const shortCircuits = new Set([
  ts.SyntaxKind.AmpersandAmpersandToken,
  ts.SyntaxKind.BarBarToken,
  ts.SyntaxKind.QuestionQuestionToken,
  ts.SyntaxKind.AmpersandAmpersandEqualsToken,
  ts.SyntaxKind.BarBarEqualsToken,
  ts.SyntaxKind.QuestionQuestionEqualsToken,
]);
