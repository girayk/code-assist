import ts from "typescript";
import { Failure, Fields, Language, Value, place, unbox } from "./language";
import { Context } from "./model";
import { construction } from "./participants";
import { compatibilityGuarded } from "./guards";
import { matchMemberPattern } from "./pack";
import { type Check, checkWhenArg } from "./fields/condition";
import { predicate } from "./fields/predicate";
import { type ArgumentContract, argumentResult } from "./fields/argument";
import {
  isEvaluableCall,
  projectMember,
  receiverModified,
  callCause,
  applicationSite,
  chainedSite,
  isInside,
} from "./fields/call-site";
export { builtinName } from "./fields/instance-of";
export { receiverModified } from "./fields/call-site";

// Keep only the final write for each property. A dynamic spread hides earlier writes.
export function attributes(
  lang: Language,
  node: ts.JsxOpeningElement | ts.JsxSelfClosingElement,
  wanted?: ReadonlySet<string>,
) {
  const props = new Fields();
  for (const a of node.attributes.properties) {
    lang.tick();
    if (ts.isJsxSpreadAttribute(a)) {
      const source = lang.value(a.expression);
      if (!(source instanceof Fields) || source.opaque) {
        props.clear();
        props.expressions.clear();
        props.opaque = true;
      }
      if (source instanceof Fields) {
        for (const [k, v] of source) {
          lang.tick();
          if (wanted && !wanted.has(k)) continue;
          props.set(k, v);
          const expr = source.expressions.get(k);
          if (expr) props.expressions.set(k, expr);
          else props.expressions.delete(k);
        }
        for (const k of source.maybe) {
          lang.tick();
          if (wanted && !wanted.has(k)) continue;
          props.delete(k);
          props.expressions.delete(k);
          props.maybe.add(k);
        }
      }
    } else {
      const name = a.name.getText();
      if (wanted && !wanted.has(name)) continue;
      const x = a.initializer;
      const v = !x
        ? true
        : ts.isStringLiteral(x)
          ? x.text
          : ts.isJsxExpression(x) && x.expression
            ? lang.value(x.expression)
            : new Failure("Dynamic JSX attribute");
      props.set(name, v);
      if (x && ts.isJsxExpression(x) && x.expression)
        props.expressions.set(name, unbox(x.expression));
      else props.expressions.delete(name);
    }
  }
  return props;
}

export function checkFields(
  c: Context,
  lang: Language,
  node: ts.Node,
  checks: Check[],
  origin: string,
  owner: string,
  instance = false,
  via?: string,
  chained = false,
  member?: string,
  allowDeferred = true,
  sequential = false,
) {
  const p = place(node);
  const scoped = c.partition(p.file, JSON.stringify([owner, origin]));
  let enabled: boolean | undefined = true;
  const wanted =
    (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
    !checks.some((check) => check.expect === "allowedKeys")
      ? new Set(
          checks.flatMap((check) => [
            ...check.fields,
            ...(check.when ? [check.when.field] : []),
            ...[check.unlessTrue ?? []].flat(),
            ...(check.unlessEquals ? [check.unlessEquals.field] : []),
          ]),
        )
      : undefined;
  let jsxProps: Fields | undefined;
  for (const check of checks) {
    if (
      check.member &&
      (!member || !matchMemberPattern(check.member, member))
    )
      continue;
    if (enabled === false) {
      scoped.inapplicable(check.rule, p);
      continue;
    }
    let input: Value;
    let callArgs: readonly ts.Expression[] | undefined;
    if (ts.isCallExpression(node)) {
      const ok = instance
        ? via === "construction" && !chained && !allowDeferred
          ? Boolean(construction(lang, node, origin))
          : (via === "result" ||
              via === "callback" ||
              (via === "construction" &&
                !receiverModified(lang, node.expression))) &&
            !projectMember(lang, node.expression) &&
            isEvaluableCall(lang, node)
        : isEvaluableCall(lang, node);
      if (ok) callArgs = node.arguments;
      input =
        !ok ||
        node.arguments.slice(0, check.argument! + 1).some(ts.isSpreadElement)
          ? new Failure("Unproven invocation")
          : node.arguments[check.argument!]
            ? lang.value(node.arguments[check.argument!])
            : undefined;
    } else if (ts.isNewExpression(node)) {
      const args = node.arguments ?? [];
      if (isEvaluableCall(lang, node)) callArgs = args;
      input =
        !isEvaluableCall(lang, node) ||
        args.slice(0, check.argument! + 1).some(ts.isSpreadElement)
          ? new Failure("Unproven invocation")
          : args[check.argument!]
            ? lang.value(args[check.argument!])
            : undefined;
    } else if (ts.isDecorator(node)) {
      const call = node.expression;
      if (!applicationSite(lang, node, undefined)) {
        input = new Failure("Unproven decorator");
      } else if (!ts.isCallExpression(call)) {
        input = undefined;
      } else if (
        call.arguments.slice(0, check.argument! + 1).some(ts.isSpreadElement)
      ) {
        input = new Failure("Unproven decorator arguments");
      } else {
        callArgs = call.arguments;
        input = call.arguments[check.argument!]
          ? lang.value(call.arguments[check.argument!])
          : undefined;
      }
    } else if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node))
      input = jsxProps ??= attributes(lang, node, wanted);
    else throw Error("Unsupported field site");
    if (check.whenArg) {
      const guard = callArgs
        ? checkWhenArg(lang, callArgs, check.whenArg)
        : undefined;
      if (guard === false) {
        scoped.inapplicable(check.rule, p);
        continue;
      }
      if (guard === undefined) input = new Failure("Unresolved condition arg");
    }
    let result: ReturnType<typeof predicate> = enabled
      ? predicate(lang, input, check)
      : undefined;
    const guarded = result === false && compatibilityGuarded(lang, node);
    if (guarded) result = undefined;
    if (result === "inactive") {
      scoped.inapplicable(check.rule, p);
      continue;
    }
    if (result === undefined) {
      const cause = callCause(lang, origin, guarded, callArgs ? [] : [node]);
      scoped.gap(
        cause?.reason ??
          "Cannot verify " + origin + " " + check.fields.join(", "),
        p,
        [check.rule.id],
        cause?.at,
      );
    }
    const message =
      check.expect === "absent"
        ? (check.rule.requirement ??
          origin + " disallows " + check.fields.join(", "))
        : check.expect === "allowedKeys"
          ? (check.rule.requirement ??
            origin + " allows only " + check.fields.join(", "))
          : check.expect === "exclusiveKeys"
            ? (check.rule.requirement ??
              origin + " disallows combining " + check.fields.join(", "))
            : check.expect === "oneOf"
              ? (check.rule.requirement ??
                origin + " requires valid " + check.fields.join(", "))
              : origin + " requires " + check.fields.join(" and ");
    scoped.check(
      check.rule,
      JSON.stringify([p.file, owner, origin]),
      p,
      result === false,
      message,
    );
    if (sequential) enabled = result;
  }
}
export function checkArgument(
  c: Context,
  lang: Language,
  node: ts.Node,
  spec: ArgumentContract,
  origin: string,
  owner: string,
  target?: string,
  instance = false,
  via?: string,
  chained = false,
  allowDeferred = true,
) {
  const call = ts.isDecorator(node) ? node.expression : node;
  const p = place(node);
  let result: boolean | undefined;
  let reached = false;
  const site = chainedSite(node, spec.chain ?? []);
  const scoped = c.partition(p.file, JSON.stringify([owner, origin]));
  if (!site || (spec.notInside && isInside(lang, node, spec.notInside))) {
    scoped.inapplicable(spec.rule, p);
    return;
  }
  if (
    (ts.isCallExpression(call) || ts.isNewExpression(call)) &&
    (instance
      ? ts.isCallExpression(call) &&
        (via === "construction" && !chained && !allowDeferred
          ? Boolean(construction(lang, call, origin))
          : (via === "result" ||
              via === "callback" ||
              (via === "construction" &&
                !receiverModified(lang, call.expression))) &&
            !projectMember(lang, call.expression) &&
            isEvaluableCall(lang, call))
      : applicationSite(lang, site, spec.within)) &&
    (spec.test.kind === "decoratorTarget" ||
      !call.arguments?.slice(0, spec.argument + 1).some(ts.isSpreadElement))
  ) {
    reached = true;
    if (spec.whenArg) {
      const guard = checkWhenArg(lang, call.arguments ?? [], spec.whenArg);
      if (guard === false) {
        scoped.inapplicable(spec.rule, p);
        return;
      }
      if (guard === undefined) {
        scoped.gap("Unresolved condition argument of " + origin, p, [
          spec.rule.id,
        ]);
        scoped.check(
          spec.rule,
          JSON.stringify([p.file, owner, origin]),
          p,
          false,
          spec.rule.requirement ??
            origin + " has an invalid argument at index " + spec.argument,
        );
        return;
      }
    }
    const stacked =
      spec.test.kind === "decoratorTarget" &&
      target === "accessor" &&
      ts.isDecorator(node) &&
      ts.canHaveDecorators(node.parent) &&
      ts.getDecorators(node.parent)?.at(-1) !== node;
    if (!stacked)
      result = argumentResult(
        lang,
        spec.test,
        call.arguments?.[spec.argument],
        target,
      );
  }
  const guarded = result === false && compatibilityGuarded(lang, node);
  if (guarded) result = undefined;
  if (result === undefined) {
    const cause = callCause(lang, origin, guarded, reached ? [] : [call, site]);
    scoped.gap(
      cause?.reason ?? "Unresolved argument of " + origin,
      p,
      [spec.rule.id],
      cause?.at,
    );
  }
  const test = spec.test;
  scoped.check(
    spec.rule,
    JSON.stringify([p.file, owner, origin]),
    p,
    result === false,
    test.kind === "prefix"
      ? origin + " requires prefix " + test.prefix
      : test.kind === "exclusiveTruthy"
        ? origin + " cannot combine " + test.fields.join(" and ")
        : (spec.rule.requirement ??
          origin + " has an invalid argument at index " + spec.argument),
  );
}
