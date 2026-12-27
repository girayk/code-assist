import ts from "typescript";
import { Context } from "./model";
import { evaluateCandidates } from "./coverage";
import {
  Language,
  Fields,
  Failure,
  identity,
  place,
  relative,
} from "./language";
import { type Scope, type Class, origin } from "./application/access";
export { declaredLifetime, checkAccess } from "./application/access";
export {
  moduleOrigin,
  loadedFiles,
  passesOn,
  reaches,
} from "./application/reach";
export { checkCompiled } from "./application/compiled";

type HandlerChecks = NonNullable<Scope["handlerChecks"]>;
function middleware(
  c: Context,
  lang: Language,
  cls: Class,
  method: ts.MethodDeclaration,
  s: HandlerChecks["builder"],
  group: string,
) {
  const param = method.parameters[0];
  if (
    !param?.type ||
    !ts.isTypeReferenceNode(param.type) ||
    lang.origin(param.type.typeName, true) !== origin(s.receiver) ||
    lang.modified(param)
  )
    return;
  const inputs: {
    arg: ts.Expression;
    call: ts.CallExpression;
    index: number;
  }[] = [];
  for (const st of method.body?.statements ?? []) {
    if (!ts.isExpressionStatement(st)) break;
    const call = st.expression;
    if (
      !ts.isCallExpression(call) ||
      !ts.isPropertyAccessExpression(call.expression) ||
      call.expression.name.text !== s.finish
    )
      continue;
    const input = call.expression.expression;
    if (
      !ts.isCallExpression(input) ||
      !ts.isPropertyAccessExpression(input.expression) ||
      input.expression.name.text !== s.apply ||
      lang.declaration(input.expression.expression) !== param
    )
      continue;
    for (const [index, arg] of input.arguments.entries())
      inputs.push({ arg, call: input, index });
  }
  const planned = inputs.flatMap(({ arg, call, index }) => {
    const result = lang.value(arg);
    const values = Array.isArray(result) ? result : [result];
    return values.map((item, itemIndex) => {
      const candidate = JSON.stringify([
        "middleware",
        group,
        relative(cls),
        cls.getStart(),
        method.getStart(),
        call.getStart(),
        index,
        itemIndex,
      ]);
      c.plan.expect(candidate, [s.rule]);
      return { arg, item, candidate };
    });
  });
  const candidates = planned.map(({ arg, item, candidate }) => () => {
    const scoped = c.candidate(candidate);
    lang.tick();
    const at = place(arg);
    const unknown = item instanceof Failure || ts.isSpreadElement(arg);
    if (unknown) scoped.gap("Unresolved builder input", at, [s.rule.id]);
    const invalid =
      !!item &&
      !unknown &&
      (typeof item !== "object" ||
        item instanceof Fields ||
        Array.isArray(item));
    scoped.check(
      s.rule,
      identity(cls)!,
      at,
      invalid,
      "Non-callable " + s.apply + " input",
    );
  });
  evaluateCandidates(candidates);
}
export function checkHandlers(
  c: Context,
  lang: Language,
  u: { node: Class | ts.CallExpression; handlers: Class[]; group: string },
  application: string,
  s: HandlerChecks,
  routes: NonNullable<Scope["routes"]>,
  hierarchy: (cls: Class) => { chain: Class[]; complete: boolean },
  methods: (cls: Class) => Iterable<ts.MethodDeclaration>,
) {
  const scope = JSON.stringify([application, u.group]);
  if (ts.isClassDeclaration(u.node))
    for (const method of methods(u.node)) {
      if (ts.isIdentifier(method.name) && method.name.text === s.builder.method)
        middleware(c, lang, u.node, method, s.builder, scope);
    }
  const planned = [...new Set(u.handlers)].map((owner) => {
    const requiredCandidate = JSON.stringify([
      "handler-required",
      scope,
      relative(owner),
      owner.getStart(),
    ]);
    c.plan.expect(requiredCandidate, [s.required]);
    return { owner, requiredCandidate };
  });
  evaluateCandidates(
    planned.map(({ owner, requiredCandidate }) => () => {
      lang.tick();
      const { chain, complete } = hierarchy(owner);
      const marker = chain
        .map((cls) => lang.decorator(cls, routes.owner))
        .find(Boolean);
      const unsure =
        !complete ||
        chain.some(
          (cls) => ts.getDecorators(cls)?.length || lang.modified(cls),
        );
      const subject = JSON.stringify([u.group, identity(owner)]);
      const scoped = c.candidate(requiredCandidate);
      if (!marker && unsure)
        scoped.gap("Unresolved handler metadata", place(owner), [
          s.required.id,
          s.hostRule.id,
        ]);
      scoped.check(
        s.required,
        subject,
        place(owner),
        !marker && !unsure,
        "Missing " + routes.owner.name + " metadata",
        [place(u.node)],
      );
      const arg = marker?.arguments[0];
      if (
        !arg ||
        ![...methods(owner)].some((m) =>
          routes.methods.some((x) => lang.decorator(m, x)),
        )
      )
        return;
      const settings = lang.value(arg);
      const list =
        settings instanceof Fields
          ? settings.read(s.hostField)
          : settings instanceof Failure
            ? settings
            : undefined;
      if (list instanceof Failure) {
        const candidate = JSON.stringify([
          "handler-host-unknown",
          scope,
          relative(owner),
          owner.getStart(),
        ]);
        c.plan.expect(candidate, [s.hostRule]);
        const host = c.candidate(candidate);
        host.gap("Unresolved handler settings", place(arg), [s.hostRule.id]);
        host.check(
          s.hostRule,
          subject,
          place(arg),
          false,
          "Invalid " + s.hostField + " entry",
        );
      }
      if (!Array.isArray(list)) return;
      const hostCandidates = list.map((_, i) => {
        const candidate = JSON.stringify([
          "handler-host",
          scope,
          relative(owner),
          owner.getStart(),
          i,
        ]);
        c.plan.expect(candidate, [s.hostRule]);
        return { candidate, i };
      });
      evaluateCandidates(
        hostCandidates.map(({ candidate, i }) => () => {
          const host = c.candidate(candidate);
          const val = list[i];
          lang.tick();
          const at = place(lang.sites.get(list)?.[i] ?? arg);
          if (val instanceof Failure)
            host.gap("Unresolved host entry", at, [s.hostRule.id]);
          host.check(
            s.hostRule,
            subject,
            at,
            !(val instanceof Failure) && typeof val !== "string",
            "Invalid " + s.hostField + " entry",
          );
        }),
      );
    }),
    "controllers",
  );
}
