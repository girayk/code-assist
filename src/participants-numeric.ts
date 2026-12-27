import ts from "typescript";
import {
  Failure,
  Fields,
  Language,
  place,
  relative,
  identity,
} from "./language";
import { Context } from "./model";
import { evaluateCandidates } from "./coverage";
import { type Contract, origin, collect } from "./participants-graph";

// Compare a single active named configuration with direct class and method
// overrides. A callback, another decorator or an unresolved skip can change it.
function numericOptions(
  c: Context,
  lang: Language,
  graph: ReturnType<typeof collect>,
  s: Extract<Contract, { kind: "numericOptions" }>,
  scopeKey: string,
) {
  type Candidate = {
    id: string;
    owner: ts.ClassDeclaration;
    method: ts.MethodDeclaration;
    field: string;
  };
  const candidates: Candidate[] = [];
  const inputs: string[] = [];
  c.plan.declare([s.rule]);
  for (const owner of graph.handlers) {
    for (const method of owner.members) {
      if (
        !ts.isMethodDeclaration(method) ||
        !ts.isIdentifier(method.name) ||
        !method.body ||
        method.modifiers?.some((x) => x.kind === ts.SyntaxKind.StaticKeyword) ||
        !s.routes.some((route) => lang.decorator(method, route))
      )
        continue;
      for (const field of s.fields) {
        const id = JSON.stringify([
          "participant-numeric",
          scopeKey,
          identity(owner),
          relative(method),
          method.getStart(),
          field,
        ]);
        candidates.push({ id, owner, method, field });
        inputs.push(id);
        c.plan.expect(id, [s.rule]);
      }
    }
  }
  const domain = "participant numeric options " + scopeKey;
  c.plan.domain(domain, inputs, !graph.open);
  if (!candidates.length) return;
  let state:
    | { kind: "inactive" }
    | { kind: "unknown"; node: ts.Node; reason: string }
    | { kind: "active"; call: ts.CallExpression; base: Fields; name: string };
  if (graph.open || graph.activations.length > 1)
    state = {
      kind: "unknown",
      node: graph.activations[0]?.call ?? candidates[0].method,
      reason: "Unresolved numeric registration",
    };
  else {
    const activation = graph.activations[0];
    if (!activation || activation.origin !== origin(s.activate))
      state = { kind: "inactive" };
    else if (activation.call.arguments.length !== 1)
      state = {
        kind: "unknown",
        node: activation.call,
        reason: "Unresolved numeric registration options",
      };
    else {
      const list = lang.value(activation.call.arguments[0]);
      if (
        !Array.isArray(list) ||
        list.length !== 1 ||
        !(list[0] instanceof Fields)
      )
        state = {
          kind: "unknown",
          node: activation.call,
          reason: "Unresolved numeric registration options",
        };
      else {
        const base = list[0];
        const name = base.read(s.key) ?? s.fallback;
        if (typeof name !== "string" || base.read(s.conditional) != null)
          state = {
            kind: "unknown",
            node: activation.call,
            reason: "Unresolved conditional numeric registration",
          };
        else state = { kind: "active", call: activation.call, base, name };
      }
    }
  }
  function options(d: ts.CallExpression | undefined, key: string) {
    if (!d) return new Fields();
    const arg = d.arguments.length === 1 && lang.value(d.arguments[0]);
    if (!(arg instanceof Fields)) return;
    const selected = arg.read(key);
    return selected === undefined
      ? new Fields()
      : selected instanceof Fields
        ? selected
        : undefined;
  }
  evaluateCandidates(
    candidates.map(({ id, owner, method: m, field }) => () => {
      lang.tick();
      const scoped = c.candidate(id);
      const subject = identity(owner) + "#" + m.name.getText() + "#" + field;
      const unresolved = (node: ts.Node, reason: string) => {
        scoped.gap(reason, place(node), [s.rule.id]);
        scoped.check(s.rule, subject, place(node), false, reason);
        c.plan.scanned(domain, id);
      };
      const inactive = () => {
        scoped.inapplicable(s.rule, place(m));
        c.plan.scanned(domain, id);
      };
      if (state.kind === "inactive") return inactive();
      if (state.kind === "unknown") return unresolved(state.node, state.reason);
      const cls = lang.decorator(owner, s.marker);
      if (lang.modified(owner) || owner.heritageClauses?.length) {
        unresolved(m, "Unresolved numeric handler class");
        return;
      }
      if (!lang.decorator(owner, s.owner)) return inactive();
      if (ts.getDecorators(owner)?.length !== (cls ? 2 : 1)) {
        unresolved(m, "Unresolved numeric handler decorators");
        return;
      }
      const parent = options(cls, state.name);
      if (!parent) {
        unresolved(cls ?? m, "Unresolved class numeric options");
        return;
      }
      const guard = lang.decorator(m, s.binding);
      const local = lang.decorator(m, s.marker);
      if (!guard) return inactive();
      const guardOrigin =
        guard.arguments.length === 1
          ? lang.origin(guard.arguments[0])
          : undefined;
      if (guardOrigin !== origin(s.guard)) {
        if (!guardOrigin) unresolved(guard, "Unresolved route guard binding");
        else inactive();
        return;
      }
      if (ts.getDecorators(m)?.length !== (local ? 3 : 2)) {
        unresolved(guard, "Unresolved route option decorators");
        return;
      }
      const methodOptions = options(local, state.name);
      if (!methodOptions) {
        unresolved(local ?? guard, "Unresolved method numeric options");
        return;
      }
      const override = methodOptions.read(field);
      const inherited = override === undefined ? parent.read(field) : override;
      const value = inherited ?? state.base.read(field);
      if (value instanceof Failure) {
        unresolved(guard, "Unresolved guarded option");
        return;
      }
      const invalid =
        typeof value === "boolean" ||
        (typeof value === "string" &&
          (!value.trim() || Number.isNaN(Number(value))));
      const site =
        inherited == null ? state.call : override === undefined ? cls! : local!;
      if (invalid)
        scoped.finding(
          s.rule,
          subject,
          place(site),
          "Non-numeric " + field + " on a guarded route",
          [place(guard)],
        );
      scoped.check(
        s.rule,
        subject,
        place(site),
        false,
        "Numeric guarded option",
      );
      c.plan.scanned(domain, id);
    }),
  );
}

export { numericOptions };
