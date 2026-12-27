import ts from "typescript";
import { Language, Failure, Place, place, relative, unbox } from "./language";
import { Context } from "./model";
import { FileMap } from "./pack";
import { type Fn, type Bindings, destination } from "./flows-callable";

type Flow = NonNullable<FileMap["flows"]>[number];

function traceCalls(
  c: Context,
  lang: Language,
  scope: Set<string>,
  spec: Extract<Flow, { kind: "excludeCall" }>,
  entry: Fn,
  key: string,
  site: Place,
  initialEnv: Bindings = new Map(),
) {
  const targets = new Set(
    [spec.target, ...(spec.alternatives ?? [])].map(
      (t) => t.from + "#" + t.name,
    ),
  );
  const stack = new Set<Fn>();
  const reached = new Map<
    ts.CallExpression,
    { chain: Place[]; certain: boolean; expected: string }
  >();
  let remaining = 512;
  const gap = (message: string, p: Place) => c.gap(message, p, [spec.rule.id]);
  // A branch can have more than one possible completion. Only a normal
  // completion reaches the next statement. A callee return resumes its caller.
  const Next = 1,
    Returned = 2,
    Thrown = 4;
  const then = (state: number, run: (sure: boolean) => number) =>
    state & Next ? (state & ~Next) | run(state === Next) : state;
  function visit(
    fn: Fn,
    chain: Place[],
    env: Bindings,
    certain: boolean,
    defaults: ts.Expression[] = [],
  ): number {
    lang.tick();
    if (!fn.body || !scope.has(relative(fn))) {
      gap("Invocation leaves the entry scope", chain.at(-1) ?? place(fn));
      return Next | Thrown;
    }
    if (stack.has(fn) || chain.length > 32 || --remaining < 0) {
      if (remaining >= -1) gap("Recursive or bounded invocation", place(fn));
      return Next | Thrown;
    }
    stack.add(fn);
    const condition = (e: ts.Expression) => {
      const decision = destination(lang, e, env);
      if (typeof decision === "boolean") return decision;
      const v = lang.value(e);
      return typeof v === "boolean" ? v : undefined;
    };
    const expression = (
      expr: ts.Expression,
      sure: boolean,
      awaited = false,
    ): number => {
      lang.tick();
      const e = unbox(expr);
      if (ts.isAwaitExpression(e)) return expression(e.expression, sure, true);
      if (ts.isConditionalExpression(e)) {
        return then(expression(e.condition, sure), (ok) => {
          const test = condition(e.condition);
          if (test !== undefined)
            return expression(
              test ? e.whenTrue : e.whenFalse,
              sure && ok,
              awaited,
            );
          return (
            expression(e.whenTrue, false, awaited) |
            expression(e.whenFalse, false, awaited)
          );
        });
      }
      if (ts.isBinaryExpression(e)) {
        return then(expression(e.left, sure), (ok) => {
          const op = e.operatorToken.kind;
          if (
            op === ts.SyntaxKind.AmpersandAmpersandToken ||
            op === ts.SyntaxKind.BarBarToken ||
            op === ts.SyntaxKind.QuestionQuestionToken ||
            op === ts.SyntaxKind.AmpersandAmpersandEqualsToken ||
            op === ts.SyntaxKind.BarBarEqualsToken ||
            op === ts.SyntaxKind.QuestionQuestionEqualsToken
          ) {
            const nullish =
              op === ts.SyntaxKind.QuestionQuestionToken ||
              op === ts.SyntaxKind.QuestionQuestionEqualsToken;
            const left = nullish ? lang.value(e.left) : undefined;
            const wanted =
              op === ts.SyntaxKind.AmpersandAmpersandToken ||
              op === ts.SyntaxKind.AmpersandAmpersandEqualsToken;
            const test = nullish
              ? left instanceof Failure
                ? undefined
                : left == null
              : condition(e.left);
            if (test === undefined)
              return Next | expression(e.right, false, awaited);
            if (test !== (nullish || wanted)) return Next;
          }
          return expression(e.right, sure && ok);
        });
      }
      if (ts.isPrefixUnaryExpression(e)) return expression(e.operand, sure);
      if (ts.isVoidExpression(e) || ts.isTypeOfExpression(e))
        return expression(e.expression, sure);
      if (!ts.isCallExpression(e)) {
        let call: ts.CallExpression | undefined;
        const inspect = (node: ts.Node) => {
          lang.tick();
          if (call || ts.isFunctionLike(node)) return;
          if (ts.isCallExpression(node)) call = node;
          else ts.forEachChild(node, inspect);
        };
        inspect(e);
        if (call) gap("Unsupported invocation expression", place(call));
        return Next;
      }
      const optional = ts.isOptionalChain(e);
      let state = expression(e.expression, sure);
      const active = sure && !optional;
      for (const arg of e.arguments)
        state = then(state, (ok) =>
          expression(
            ts.isSpreadElement(arg) ? arg.expression : arg,
            active && ok,
          ),
        );
      const result = then(state, (ok) => {
        // Only a populated, direct literal proves an eager callback call.
        // Check the first present element. A prior callback might otherwise
        // throw or mutate the array before a later element is visited.
        const callee = unbox(e.expression);
        if (
          ts.isPropertyAccessExpression(callee) &&
          ["map", "forEach"].includes(callee.name.text) &&
          e.arguments.length === 1
        ) {
          const array = unbox(callee.expression);
          if (ts.isArrayLiteralExpression(array)) {
            const first = array.elements.find(
              (x) => !ts.isOmittedExpression(x),
            );
            if (!first) return Next;
            if (
              !array.elements.every(
                (x) =>
                  ts.isOmittedExpression(x) ||
                  ts.isStringLiteralLike(x) ||
                  ts.isNumericLiteral(x) ||
                  x.kind === ts.SyntaxKind.TrueKeyword ||
                  x.kind === ts.SyntaxKind.FalseKeyword ||
                  x.kind === ts.SyntaxKind.NullKeyword,
              )
            ) {
              gap("Unresolved array dispatch", place(e));
              return Next | Thrown;
            }
            const callback = destination(lang, e.arguments[0], env);
            if (
              typeof callback === "object" &&
              callback.parameters.every(
                (p) =>
                  ts.isIdentifier(p.name) &&
                  !p.initializer &&
                  !p.dotDotDotToken,
              )
            ) {
              const bindings = new Map(env);
              for (const [i, param] of callback.parameters.entries())
                bindings.set(
                  param,
                  i === 0 ? destination(lang, first, env) : undefined,
                );
              const completion = visit(
                callback,
                [...chain, place(e)],
                bindings,
                active && ok,
              );
              if (array.elements.length > 1)
                gap("Additional callback invocations", place(e));
              return callback.modifiers?.some(
                (x) => x.kind === ts.SyntaxKind.AsyncKeyword,
              )
                ? Next
                : completion;
            }
          }
        }
        const target = destination(lang, e.expression, env);
        if (typeof target === "string" && targets.has(target)) {
          if (!reached.get(e)?.certain)
            reached.set(e, { chain, certain: active && ok, expected: target });
        } else if (typeof target === "object") {
          const bindings = new Map(env);
          const spread = e.arguments.some(ts.isSpreadElement);
          const initializers: ts.Expression[] = [];
          for (const [i, param] of target.parameters.entries()) {
            if (!ts.isIdentifier(param.name) || param.dotDotDotToken) continue;
            let arg = e.arguments[i];
            const useDefault =
              !spread &&
              param.initializer &&
              (!arg || lang.value(arg) === undefined);
            if (useDefault && param.initializer) {
              arg = param.initializer;
              initializers.push(arg);
            }
            bindings.set(
              param,
              !spread && arg
                ? destination(lang, arg, useDefault ? bindings : env)
                : undefined,
            );
          }
          const completion = visit(
            target,
            [...chain, place(e)],
            bindings,
            active && ok,
            initializers,
          );
          if (
            !awaited &&
            target.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword)
          )
            return Next;
          return completion;
        } else if (target === undefined) {
          gap("Unresolved invocation target", place(e));
        }
        return Next;
      });
      return optional ? result | Next : result;
    };
    const step = (st: ts.Statement, sure: boolean): number => {
      lang.tick();
      if (ts.isBlock(st)) {
        let state = Next;
        for (const item of st.statements) {
          if (!(state & Next)) break;
          state = then(state, (ok) => step(item, sure && ok));
        }
        return state;
      }
      if (ts.isIfStatement(st)) {
        return then(expression(st.expression, sure), (ok) => {
          const test = condition(st.expression);
          if (test === true) return step(st.thenStatement, sure && ok);
          if (test === false)
            return st.elseStatement ? step(st.elseStatement, sure && ok) : Next;
          return (
            step(st.thenStatement, false) |
            (st.elseStatement ? step(st.elseStatement, false) : Next)
          );
        });
      }
      if (ts.isReturnStatement(st) || ts.isThrowStatement(st)) {
        const result = st.expression ? expression(st.expression, sure) : Next;
        return then(result, () =>
          ts.isThrowStatement(st) ? Thrown : Returned,
        );
      }
      if (ts.isExpressionStatement(st)) return expression(st.expression, sure);
      if (ts.isVariableStatement(st)) {
        let state = Next;
        for (const d of st.declarationList.declarations)
          if (d.initializer)
            state = then(state, (ok) => expression(d.initializer!, sure && ok));
        return state;
      }
      if (!ts.isFunctionDeclaration(st) && !ts.isEmptyStatement(st)) {
        gap("Unsupported invocation path", place(st));
        return Next | Returned | Thrown;
      }
      return Next;
    };
    // Evaluate parameter defaults with callee bindings and recursion guards.
    let initialized = Next;
    for (const init of defaults)
      initialized = then(initialized, (ok) => expression(init, certain && ok));
    const body = fn.body;
    const exits = then(initialized, (ok) =>
      ts.isBlock(body)
        ? step(body, certain && ok)
        : expression(body, certain && ok),
    );
    stack.delete(fn);
    return (exits & Thrown) | (exits & (Next | Returned) ? Next : 0);
  }
  visit(entry, [site], initialEnv, true);
  let violation = false;
  for (const [call, { chain, certain, expected }] of reached) {
    c.observe(
      place(call),
      "invocation",
      expected,
      certain ? "observed" : "conditional",
      key,
      chain,
      { depth: chain.length },
    );
    if (!certain) {
      gap("Conditional invocation of " + expected, place(call));
      continue;
    }
    const message =
      expected.split("#").at(-1) + " is unavailable in this entry";
    if (violation) c.finding(spec.rule, key, place(call), message, chain);
    else c.check(spec.rule, key, place(call), true, message, chain);
    violation = true;
  }
  if (!violation) c.check(spec.rule, key, site, false, "No proven invocation");
}

export { type Flow, traceCalls };
