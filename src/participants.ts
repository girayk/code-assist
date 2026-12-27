import ts from "typescript";
import {
  Failure,
  Fields,
  Language,
  place,
  relative,
  identity,
} from "./language";
import { receiverCalls, reachedEntry } from "./receivers";
import { Context } from "./model";
import { evaluateCandidates } from "./coverage";
import {
  type Spec,
  type Contract,
  isClass,
  collect,
} from "./participants/graph";
import { named } from "./participants/names";
import { inspectMethods } from "./participants/methods";
import { numericOptions } from "./participants/numeric";
export { checkPayload, construction } from "./participants/payload";

type OrdinaryContract = Extract<
  Contract,
  { kind: "integerArgument" | "extends" | "instanceMethod" }
>;
const ordinaryContract = (check: Contract): check is OrdinaryContract =>
  check.kind === "integerArgument" ||
  check.kind === "extends" ||
  check.kind === "instanceMethod";

// Absence is evidence only after a closed, inspectable ancestry chain.
function conforms(
  lang: Language,
  owner: ts.ClassDeclaration,
  s: Contract,
): boolean | undefined {
  let current = owner;
  const seen = new Set<ts.ClassDeclaration>();
  while (!seen.has(current)) {
    lang.tick();
    seen.add(current);
    if (
      lang.modified(current) ||
      (ts.getDecorators(current)?.length ?? 0) > (current === owner ? 1 : 0)
    )
      return;
    for (const m of current.members) {
      lang.tick();
      if (
        ts.isClassStaticBlockDeclaration(m) ||
        ts.isConstructorDeclaration(m) ||
        (ts.canHaveDecorators(m) && ts.getDecorators(m)?.length)
      )
        return;
      if (s.kind !== "instanceMethod") continue;
      if (
        ts.canHaveModifiers(m) &&
        ts.getModifiers(m)?.some((x) => x.kind === ts.SyntaxKind.StaticKeyword)
      )
        continue;
      if (!m.name || ts.isComputedPropertyName(m.name)) return;
      if (
        (ts.isIdentifier(m.name) || ts.isStringLiteralLike(m.name)) &&
        m.name.text === s.method
      )
        return ts.isMethodDeclaration(m) && m.body ? true : undefined;
    }
    const parent = current.heritageClauses?.find(
      (x) => x.token === ts.SyntaxKind.ExtendsKeyword,
    )?.types[0]?.expression;
    if (!parent) return false;
    if (
      s.kind === "extends" &&
      lang.origin(parent) === s.base.from + "#" + s.base.name
    )
      return true;
    const next = lang.value(parent);
    if (!isClass(next)) return;
    current = next;
  }
}

export function participants(
  c: Context,
  lang: Language,
  s: Spec,
  boots: { boot: ts.CallExpression; key: string }[],
) {
  const ids = s.contracts.map((x) => x.rule.id);
  for (const { boot, key: input } of boots) {
    lang.tick();
    c.plan.scanned("participant boots", input);
    if (!ts.isPropertyAccessExpression(boot.expression)) {
      c.plan.partial("participant boots");
      c.gap("Unresolved participant entry", place(boot), ids);
      continue;
    }
    const entry = boot.expression.name.text;
    const parent = ts.isAwaitExpression(boot.parent)
      ? boot.parent.parent
      : boot.parent;
    const label =
      ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name)
        ? parent.name.text
        : "";
    // Offsets distinguish repeated calls within one view only. Findings and
    // uncertainty must survive unrelated edits before the application entry.
    const key = JSON.stringify([relative(boot), entry, label]);
    const planKey = JSON.stringify([key, boot.getStart()]);
    const domain = "participant contracts " + planKey;
    const scoped = c.partition(key);
    const gap = (site: ts.Node) =>
      scoped.gap("Unresolved participant scope", place(site), ids);
    if (!reachedEntry(lang, boot)) {
      gap(boot);
      c.plan.domain(domain, [], false);
      continue;
    }
    const activation = s.activation;
    if (activation?.skipOption) {
      let defer = false;
      for (const arg of boot.arguments.slice(1)) {
        const opts = lang.value(arg);
        if (opts === undefined) continue;
        if (!(opts instanceof Fields)) {
          defer = true;
          break;
        }
        const value = opts.read(activation.skipOption);
        if (value !== undefined && value !== false) {
          defer = true;
          break;
        }
      }
      if (defer) {
        gap(boot);
        c.plan.domain(domain, [], false);
        continue;
      }
    }
    if (
      activation &&
      !activation.automatic.includes(entry) &&
      !receiverCalls(lang, boot, () => gap(boot)).some((x) =>
        activation.calls.includes(x.method),
      )
    )
      continue;
    const graph = collect(lang, s, boot, gap);
    if (s.handlers) inspectMethods(scoped, lang, boot, graph, s);
    // Enumerate ordinary provider contract sites before reading their
    // arguments or ancestry. Special aggregate checks have their own domains.
    const plannedInputs: string[] = [];
    const plannedCandidates: {
      candidate: string;
      check: OrdinaryContract;
      owner: ts.ClassDeclaration;
      unit: string;
      site: ts.Node;
      marker: ts.CallExpression;
    }[] = [];
    const plannedRules = s.contracts
      .filter(ordinaryContract)
      .map((check) => check.rule);
    c.plan.declare(plannedRules);
    for (const [checkIndex, check] of s.contracts.entries()) {
      if (!ordinaryContract(check)) continue;
      for (const { owner, unit, site } of graph.entries) {
        const marker = lang.decorator(owner, check.marker);
        if (!marker) continue;
        const candidate = JSON.stringify([
          "participant",
          planKey,
          checkIndex,
          unit,
          identity(owner),
        ]);
        plannedInputs.push(candidate);
        plannedCandidates.push({ candidate, check, owner, unit, site, marker });
        c.plan.expect(candidate, [check.rule]);
      }
    }
    c.plan.domain(domain, plannedInputs, !graph.open);
    for (const check of s.contracts) {
      if (ordinaryContract(check)) continue;
      if (
        check.kind === "handlerOnly" ||
        check.kind === "filterResult" ||
        check.kind === "nativeConflict"
      )
        continue;
      if (check.kind === "numericOptions") {
        numericOptions(scoped, lang, graph, check, planKey);
        continue;
      }
      if (check.kind === "uniqueName") {
        named(scoped, lang, graph, check, key, boot);
        continue;
      }
    }
    evaluateCandidates(
      plannedCandidates.map(
        ({ candidate, check, owner, unit, site, marker }) =>
          () => {
            lang.tick();
            let ok: boolean | undefined;
            if (check.kind === "integerArgument") {
              const expr = marker.arguments[check.argument];
              const value = expr && lang.value(expr);
              if (
                !lang.modified(owner) &&
                ts.getDecorators(owner)?.length === 1 &&
                !marker.arguments.some(ts.isSpreadElement) &&
                !(value instanceof Failure)
              ) {
                if (
                  value == null ||
                  value instanceof Fields ||
                  Array.isArray(value)
                )
                  ok = true;
                else if (typeof value !== "object")
                  ok = Number.isInteger(value);
              }
            } else ok = conforms(lang, owner, check);
            const subject = JSON.stringify([key, unit, identity(owner)]);
            const local = c.candidate(candidate).partition(key, subject);
            if (ok === undefined)
              local.gap("Unresolved participant shape", place(marker), [
                check.rule.id,
              ]);
            local.check(
              check.rule,
              subject,
              place(marker),
              ok === false,
              "Invalid " + check.marker.name + " provider",
              [place(site), place(boot)],
            );
            c.plan.scanned(domain, candidate);
          },
      ),
    );
  }
}
