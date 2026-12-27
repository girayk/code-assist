import ts from "typescript";
import { evaluateCandidates } from "../coverage";
import {
  Failure,
  Fields,
  Language,
  Value,
  functionValue,
  place,
  relative,
  unbox,
} from "../language";
import { Context } from "../model";
import { Pack } from "../pack";
import { keepsValues, receiverCalls } from "../receivers";

type Contracts = NonNullable<NonNullable<Pack["scope"]>["applicationCalls"]>;
type Call = ReturnType<typeof receiverCalls>[number];
const origin = (token: { from: string; name: string }) =>
  token.from + "#" + token.name;

// Object-shaped values may implement a compatible method. Only reject inputs
// whose projected value proves the operation is unavailable.
function list(value: Value, method: string): boolean | undefined {
  if (Array.isArray(value)) return true;
  if (value instanceof Failure) return;
  if (value instanceof Fields)
    return value.read(method) === undefined && !value.has("__proto__")
      ? false
      : undefined;
  if (value !== null && typeof value === "object") return;
  return false;
}
function valid(
  lang: Language,
  spec: Contracts[number]["argument"],
  item: Call,
): boolean | undefined {
  const value = item.arg;
  if (value instanceof Failure || item.call.arguments.some(ts.isSpreadElement))
    return;
  switch (spec.kind) {
    case "optionalList": {
      if (!value) return true;
      if (!Array.isArray(value)) return list(value, spec.map);
      let complete = true;
      const sites = lang.sites.get(value);
      for (const [index, entry] of value.entries()) {
        lang.tick();
        const site = sites?.[index];
        if (site && ts.isOmittedExpression(site)) continue;
        if (entry == null) return false;
        if (typeof entry === "object") complete = false;
      }
      return complete ? true : undefined;
    }
    case "filter": {
      if (value === undefined) return true;
      if (value === null || typeof value !== "object") return false;
      if (!(value instanceof Fields)) return;
      if (value.has(spec.bypass)) return true;
      if (value.opaque || value.has("__proto__")) return;
      if (!value.has(spec.list)) return true;
      if (item.call.arguments.length > 1) return;
      return list(value.read(spec.list), spec.method);
    }
    case "loader": {
      if (
        value == null ||
        typeof value !== "object" ||
        Array.isArray(value) ||
        value instanceof Fields
      )
        return false;
      const result = lang.project(value);
      if (result instanceof Failure) return;
      if (result == null || typeof result !== "object") return false;
      const target = functionValue(
        result instanceof Fields ? result.read(spec.module) : result,
      );
      if (
        target &&
        typeof target === "object" &&
        "kind" in target &&
        ts.isClassDeclaration(target)
      )
        return true;
      return;
    }
  }
}

export function checkApplicationCalls(
  c: Context,
  lang: Language,
  entries: { boot: ts.CallExpression; key: string }[],
  contracts: Contracts,
  open: boolean,
  imports: Set<string>,
  root: string,
  domain: string,
) {
  for (const { boot, key: input } of entries) {
    c.plan.scanned(domain, input);
    const tasks: (() => void)[] = [];
    const gap = () =>
      c.gap(
        "Unresolved application receiver",
        place(boot),
        contracts.map((x) => x.rule.id),
      );
    function plan(
      spec: Contracts[number],
      item: Call,
      lookup?: ts.CallExpression,
    ) {
      if (!spec.methods.includes(item.method)) return;
      const service = spec.service;
      const key = JSON.stringify([
        "application call",
        relative(boot),
        boot.getStart(),
        relative(item.call),
        item.call.getStart(),
        tasks.length,
      ]);
      c.plan.expect(key, [spec.rule]);
      tasks.push(() => {
        const scoped = c.candidate(key);
        const at = place(item.call);
        const certain =
          !service ||
          (!open &&
            keepsValues(lang, boot, service.replacementOption) &&
            lookup?.arguments.length === 1 &&
            (!service.providedBy || imports.has(origin(service.providedBy))));
        const result = certain ? valid(lang, spec.argument, item) : undefined;
        if (result === undefined)
          scoped.gap("Unresolved call to " + item.method, at, [spec.rule.id]);
        scoped.check(
          spec.rule,
          JSON.stringify([
            relative(boot),
            root,
            item.name,
            service?.token.name,
            item.method,
          ]),
          at,
          result === false,
          "Invalid argument to " + item.method,
          [place(boot), ...(lookup ? [place(lookup)] : [])],
        );
      });
    }
    for (const item of receiverCalls(lang, boot, gap, "application")) {
      for (const spec of contracts) {
        lang.tick();
        if (!spec.service) {
          if (!item.lookup) plan(spec, item);
          continue;
        }
        const lookup = item.lookup ?? item.call;
        if (
          !ts.isPropertyAccessExpression(lookup.expression) ||
          lookup.expression.name.text !== spec.service.lookup
        )
          continue;
        const arg = lookup.arguments[0];
        if (!arg || lang.origin(unbox(arg)) !== origin(spec.service.token))
          continue;
        if (item.lookup) plan(spec, item, lookup);
        else
          for (const call of receiverCalls(lang, lookup, gap, "service"))
            plan(spec, call, lookup);
      }
    }
    evaluateCandidates(tasks, "application calls");
  }
}
