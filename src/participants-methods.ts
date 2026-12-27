import { inert } from "./http";
import ts from "typescript";
import {
  Failure,
  Fields,
  Language,
  place,
  relative,
  identity,
  type Place,
} from "./language";
import { Context } from "./model";
import { evaluateCandidates } from "./coverage";
import {
  type Spec,
  type Contract,
  isClass,
  origin,
  collect,
} from "./participants-graph";

function inspectMethods(
  c: Context,
  lang: Language,
  boot: ts.CallExpression,
  graph: ReturnType<typeof collect>,
  s: Spec,
) {
  const { handlers } = graph;
  const owners = new Set([...graph.entries.map((x) => x.owner), ...handlers]);
  const inherited = Array.from(handlers).some((h) => {
    lang.tick();
    return h.heritageClauses?.some(
      (x) => x.token === ts.SyntaxKind.ExtendsKeyword,
    );
  });
  const transport = s.transport;
  const opts = boot.arguments[1] && lang.value(boot.arguments[1]);
  const expr =
    transport &&
    opts instanceof Fields &&
    opts.expressions.get(transport.field);
  const mode =
    expr &&
    ts.isPropertyAccessExpression(expr) &&
    lang.origin(expr.expression) === origin(transport!.enum)
      ? expr.name.text
      : "unknown";
  type MethodContract = Extract<
    Contract,
    { kind: "handlerOnly" | "filterResult" | "nativeConflict" }
  >;
  const candidates: {
    id: string;
    check: MethodContract;
    owner: ts.ClassDeclaration;
    method: ts.MethodDeclaration;
    marker: ts.CallExpression;
  }[] = [];
  const inputs: string[] = [];
  const checks = s.contracts.filter(
    (check): check is MethodContract =>
      check.kind === "handlerOnly" ||
      check.kind === "filterResult" ||
      check.kind === "nativeConflict",
  );
  c.plan.declare(checks.map((check) => check.rule));
  for (const owner of owners) {
    lang.tick();
    for (const m of owner.members) {
      lang.tick();
      if (
        !ts.isMethodDeclaration(m) ||
        !m.body ||
        !ts.isIdentifier(m.name) ||
        m.modifiers?.some((x) => x.kind === ts.SyntaxKind.StaticKeyword)
      )
        continue;
      if (!lang.modified(owner))
        for (const marker of transport?.markers ?? []) {
          const d = lang.decorator(m, marker);
          if (d)
            c.observe(
              place(d),
              "listener",
              marker.name,
              handlers.has(owner)
                ? "controller"
                : graph.open
                  ? "unknown"
                  : "provider",
              undefined,
              [place(boot)],
              { transport: mode, method: m.name.text },
            );
        }
      for (const [index, check] of checks.entries()) {
        const mark = lang.decorator(m, check.marker);
        if (!mark) continue;
        const id = JSON.stringify([
          "participant-method",
          relative(boot),
          boot.getStart(),
          index,
          identity(owner),
          relative(m),
          m.getStart(),
        ]);
        candidates.push({ id, check, owner, method: m, marker: mark });
        inputs.push(id);
        c.plan.expect(id, [check.rule]);
      }
    }
  }
  const domain =
    "participant methods " + relative(boot) + " " + boot.getStart();
  c.plan.domain(domain, inputs, !graph.open);
  evaluateCandidates(
    candidates.map(({ id, check, owner, method, marker }) => () => {
      const scoped = c.candidate(id);
      const subject = identity(owner) + "#" + method.name.getText();
      const unknown = (site: ts.Node, reason: string) => {
        scoped.gap(reason, place(site), [check.rule.id]);
        scoped.check(check.rule, subject, place(marker), false, reason);
      };
      const inactive = () => {
        scoped.inapplicable(check.rule, place(marker));
        c.plan.scanned(domain, id);
      };
      const violation = (site: ts.Node, message: string, related: Place[]) =>
        scoped.finding(check.rule, subject, place(site), message, related);
      if (lang.modified(owner)) {
        unknown(marker, "Modified participant method owner");
        c.plan.scanned(domain, id);
        return;
      }
      const active = handlers.has(owner);
      if (check.kind === "handlerOnly") {
        const invalid =
          !active &&
          !graph.open &&
          !owner.heritageClauses?.length &&
          !inherited;
        if (invalid)
          violation(marker, "Handler registered only as a provider", [
            place(boot),
          ]);
        else if (graph.open)
          scoped.gap(
            "Unresolved participant handler ownership",
            place(marker),
            [check.rule.id],
          );
        scoped.check(
          check.rule,
          subject,
          place(marker),
          false,
          "Handler ownership",
        );
        c.plan.scanned(domain, id);
        return;
      }
      if (!active) {
        inactive();
        return;
      }
      const binding = lang.decorator(method, check.binding);
      if (!binding) {
        inactive();
        return;
      }
      if (
        ts.getDecorators(method)?.length !== 2 ||
        binding.arguments.length !== 1
      ) {
        unknown(marker, "Unresolved participant binding");
        c.plan.scanned(domain, id);
        return;
      }
      const arg = binding.arguments[0];
      if (check.kind === "nativeConflict") {
        const name = lang.origin(arg);
        if (name !== origin(check.interceptor)) {
          if (!name) unknown(binding, "Unresolved response interceptor");
          else inactive();
          c.plan.scanned(domain, id);
          return;
        }
        // Native mode is method-wide. Multiple parameter decorators can
        // overwrite the same metadata, so never judge them independently.
        const responses: ts.CallExpression[] = [];
        const origins = new Set(check.parameters.map(origin));
        for (const parameter of method.parameters) {
          for (const decorator of ts.getDecorators(parameter) ?? []) {
            lang.tick();
            const call = decorator.expression;
            if (
              ts.isCallExpression(call) &&
              origins.has(lang.origin(call.expression) ?? "")
            )
              responses.push(call);
          }
        }
        if (!responses.length) {
          inactive();
          return;
        }
        const [response] = responses;
        const options = response.arguments[0];
        const fields = options && lang.value(options);
        const mode =
          fields instanceof Fields ? fields.read(check.passthrough) : undefined;
        const uncertain =
          responses.length !== 1 ||
          response.arguments.length > 1 ||
          (options && !(fields instanceof Fields)) ||
          (mode !== undefined && typeof mode !== "boolean");
        if (uncertain) unknown(marker, "Unresolved native response options");
        else {
          if (!mode)
            violation(
              response,
              "Native response conflicts with the interceptor",
              [place(binding), place(boot)],
            );
          scoped.check(
            check.rule,
            subject,
            place(marker),
            false,
            "Native response conflict",
          );
        }
        c.plan.scanned(domain, id);
        return;
      }
      const filter = lang.value(arg);
      if (filter instanceof Failure) {
        unknown(binding, "Unresolved attached filter");
        c.plan.scanned(domain, id);
        return;
      }
      if (!isClass(filter)) {
        inactive();
        return;
      }
      if (lang.modified(filter)) {
        unknown(binding, "Modified attached filter");
        c.plan.scanned(domain, id);
        return;
      }
      if (
        !filter.heritageClauses?.some(
          (h) =>
            h.token === ts.SyntaxKind.ImplementsKeyword &&
            h.types.some(
              (t) => lang.origin(t.expression, true) === origin(check.contract),
            ),
        )
      ) {
        inactive();
        return;
      }
      const fn = filter.members.find(
        (item) =>
          ts.isMethodDeclaration(item) &&
          ts.isIdentifier(item.name) &&
          item.name.text === check.member &&
          !item.modifiers?.some(
            (x) => x.kind === ts.SyntaxKind.StaticKeyword,
          ) &&
          !ts.getDecorators(item)?.length,
      );
      if (fn && ts.isMethodDeclaration(fn) && inert(lang, fn))
        violation(fn, "Attached filter returns a plain result or no value", [
          place(binding),
          place(boot),
        ]);
      scoped.check(
        check.rule,
        subject,
        place(marker),
        false,
        "Attached filter result",
      );
      c.plan.scanned(domain, id);
    }),
  );
}

export { inspectMethods };
