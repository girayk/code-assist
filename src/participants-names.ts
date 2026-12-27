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

type Named = Extract<Contract, { kind: "uniqueName" }>;

function named(
  c: Context,
  lang: Language,
  graph: ReturnType<typeof collect>,
  s: Named,
  key: string,
  boot: ts.CallExpression,
) {
  type Candidate = {
    id: string;
    owner: ts.ClassDeclaration;
    method: ts.MethodDeclaration;
    marker: ts.CallExpression;
    site: ts.Node;
  };
  const candidates: Candidate[] = [];
  const inputs: string[] = [];
  c.plan.declare([s.rule]);
  for (const { owner, unit, site } of graph.entries) {
    for (const m of owner.members) {
      if (
        !ts.isMethodDeclaration(m) ||
        m.modifiers?.some((mod) => mod.kind === ts.SyntaxKind.StaticKeyword)
      )
        continue;
      const marker = lang.decorator(m, s.marker);
      if (!marker) continue;
      const id = JSON.stringify([
        "participant-name",
        key,
        boot.getStart(),
        s.rule.id,
        unit,
        identity(owner),
        relative(m),
        m.getStart(),
      ]);
      candidates.push({ id, owner, method: m, marker, site });
      inputs.push(id);
      c.plan.expect(id, [s.rule]);
    }
  }
  const domain =
    "participant names " + key + " " + boot.getStart() + " " + s.rule.id;
  c.plan.domain(domain, inputs, !graph.open);
  const sources = graph.activations.filter(
    (a) => a.origin === origin(s.activate),
  );
  const seen = new Map<string, ts.MethodDeclaration>();
  const ownerShape = new Map<ts.ClassDeclaration, boolean>();
  for (const { owner } of candidates) {
    if (ownerShape.has(owner)) continue;
    const decorators = ts.getDecorators(owner) ?? [];
    const injectable = lang.decorator(owner, s.participant);
    let simple =
      !lang.modified(owner) &&
      !owner.heritageClauses?.some(
        (h) => h.token === ts.SyntaxKind.ExtendsKeyword,
      ) &&
      (!decorators.length ||
        (decorators.length === 1 && injectable?.arguments.length === 0));
    const names = new Set<string>();
    for (const m of owner.members) {
      lang.tick();
      if (!ts.isMethodDeclaration(m) || !ts.isIdentifier(m.name) || !m.body) {
        simple = false;
        continue;
      }
      if (m.modifiers?.some((x) => x.kind === ts.SyntaxKind.StaticKeyword))
        continue;
      if (names.has(m.name.text)) simple = false;
      names.add(m.name.text);
    }
    ownerShape.set(owner, simple);
  }
  evaluateCandidates(
    candidates.map(({ id, owner, method, marker, site }) => () => {
      lang.tick();
      const scoped = c.candidate(id);
      const unresolved = (
        node: ts.Node,
        reason = "Unresolved named registration",
      ) => {
        scoped.gap(reason, place(node), [s.rule.id]);
        scoped.check(s.rule, id, place(node), false, reason);
        c.plan.scanned(domain, id);
      };
      if (graph.open || sources.length > 1) return unresolved(boot);
      if (!sources.length) {
        scoped.inapplicable(s.rule, place(marker));
        c.plan.scanned(domain, id);
        return;
      }
      const call = sources[0].call;
      const arg = call.arguments[0];
      const config = arg && lang.value(arg);
      if (config !== undefined && !(config instanceof Fields))
        return unresolved(call);
      if (config instanceof Fields) {
        const enabled = config.read(s.option);
        if (enabled === false) {
          scoped.inapplicable(s.rule, place(marker));
          c.plan.scanned(domain, id);
          return;
        }
        if (enabled !== true && (config.has(s.option) || config.opaque))
          return unresolved(call);
      }
      if (
        !ownerShape.get(owner) ||
        ts.getDecorators(method)?.length !== 1 ||
        lang.modified(method)
      )
        return unresolved(method);
      if (marker.arguments.some(ts.isSpreadElement)) return unresolved(marker);
      const expr = marker.arguments[s.argument];
      const value = expr && lang.value(expr);
      const name =
        s.field && value instanceof Fields ? value.read(s.field) : value;
      if (name instanceof Failure) return unresolved(marker);
      if (
        typeof name !== "string" ||
        (!name && !s.allowEmptyName) ||
        (s.field && !(value instanceof Fields))
      ) {
        scoped.inapplicable(s.rule, place(marker));
        c.plan.scanned(domain, id);
        return;
      }
      const prior = seen.get(name);
      if (!prior) seen.set(name, method);
      scoped.check(
        s.rule,
        JSON.stringify([key, name]),
        place(marker),
        !!prior,
        "Duplicate " + s.marker.name + " registration",
        prior ? [place(prior), place(call)] : [],
      );
      c.plan.scanned(domain, id);
    }),
  );
}

export { named };
