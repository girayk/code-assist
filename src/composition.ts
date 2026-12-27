import { Language, Place, relative } from "./language";
import { append, type Context } from "./model";
import type { Pack } from "./pack";
import type { Policy } from "./policy";
import type {
  CallSequenceBinding,
  CompositionPolicy,
  CompositionStageMatcher,
  DecoratorBinding,
} from "./composition-schema";
import {
  type StageUse,
  type EndpointNode,
  type PipelineNode,
  type CompositionGraph,
  prefixMatchesPath,
} from "./composition-graph";
import { compileStages } from "./composition-stages";
import { collectCallSequence } from "./composition-calls";
import { collectDecoratorComposition } from "./composition-decorators";
import {
  type CompositionCheckSpec,
  type CompositionFinding,
  type CompositionGap,
  evaluateCompositionChecks,
} from "./composition-findings";
export type { CompositionGraph } from "./composition-graph";
export { diffCompositionFindings } from "./composition-findings";
export type {
  CompositionCheckSpec,
  CompositionFinding,
  CompositionGap,
} from "./composition-findings";

export function buildCompositionGraph(
  lang: Language,
  spec: {
    stages: readonly CompositionStageMatcher[];
    bindings: readonly (CallSequenceBinding | DecoratorBinding)[];
    layerOrder?: readonly string[];
  },
): CompositionGraph {
  const compiled = compileStages(spec.stages);
  const endpoints: EndpointNode[] = [];
  const pipelines: PipelineNode[] = [];
  for (const b of spec.bindings) {
    const res =
      b.kind === "callSequence"
        ? collectCallSequence(lang, b, compiled, spec.layerOrder)
        : collectDecoratorComposition(lang, b, compiled, spec.layerOrder);
    append(endpoints, res.endpoints);
    append(pipelines, res.pipelines);
  }
  return { endpoints, pipelines };
}

export function checkPackComposition(
  c: Context,
  lang: Language,
  spec: NonNullable<Pack["composition"]>,
): void {
  const allRules = spec.checks.map((ch) => ch.rule);
  c.plan.declare(allRules);
  const domainName = "composition sources";
  c.plan.domain(domainName, lang.sources.map((sf) => relative(sf)));
  for (const sf of lang.sources) {
    c.plan.scanned(domainName, relative(sf));
  }

  const graph = buildCompositionGraph(lang, {
    stages: spec.stages,
    bindings: spec.bindings,
    layerOrder: spec.layerOrder,
  });

  for (const ch of spec.checks) {
    if (ch.kind === "sequence") {
      const scope = ch.scope ?? "all";
      const targets: { key: string; label: string; site: Place; stages: StageUse[] }[] = [];
      if (scope === "all" || scope === "pipelines") append(targets, graph.pipelines);
      if (scope === "all" || scope === "endpoints") append(targets, graph.endpoints);
      const seenPairs = new Set<string>();
      for (const target of targets) {
        const firstBefore = target.stages.findIndex((s) =>
          s.tags.includes(ch.before),
        );
        const firstAfter = target.stages.findIndex((s) =>
          s.tags.includes(ch.after),
        );
        const candKey = `${ch.rule.id}:${target.key}`;
        const cand = c.candidate(candKey);
        c.plan.expect(candKey, [ch.rule]);
        if (firstBefore === -1 || firstAfter === -1) {
          cand.inapplicable(ch.rule, target.site);
          continue;
        }
        const afterStage = target.stages[firstAfter];
        const beforeStage = target.stages[firstBefore];
        const pairKey = `${afterStage.site.file}:${afterStage.site.line}->${beforeStage.site.file}:${beforeStage.site.line}`;
        if (seenPairs.has(pairKey)) {
          cand.inapplicable(ch.rule, target.site);
          continue;
        }
        seenPairs.add(pairKey);
        const violated = firstAfter < firstBefore;
        cand.check(
          ch.rule,
          `${target.key}:${ch.before}:${ch.after}`,
          afterStage.site,
          violated,
          `Stage "${ch.after}" (${afterStage.label}) runs before required stage "${ch.before}" (${beforeStage.label}) in ${target.label}`,
          violated
            ? [{ file: beforeStage.site.file, line: beforeStage.site.line }]
            : [],
        );
      }
    } else if (ch.kind === "coverage") {
      const methodSet = ch.methods?.length
        ? new Set(ch.methods.map((m) => m.toLowerCase()))
        : undefined;
      const excludePaths = ch.excludePaths ?? [];
      const exempt = ch.exempt ?? [];
      for (const ep of graph.endpoints) {
        const candKey = `${ch.rule.id}:${ep.key}`;
        const cand = c.candidate(candKey);
        c.plan.expect(candKey, [ch.rule]);
        if (
          (methodSet && !methodSet.has(ep.method.toLowerCase())) ||
          excludePaths.some((ex) => prefixMatchesPath(ex, ep.path))
        ) {
          cand.inapplicable(ch.rule, ep.site);
          continue;
        }
        const tags = new Set(ep.stages.flatMap((s) => s.tags));
        const covered =
          exempt.some((ex) => tags.has(ex)) ||
          ch.required.some((req) => tags.has(req));
        if (!covered && ep.unresolved.length > 0) {
          cand.gap(
            `${ep.label}: ${ep.unresolved[0].reason}`,
            ep.unresolved[0].site,
            [ch.rule.id],
          );
          cand.check(
            ch.rule,
            `${ep.key}:${ch.required.join("|")}`,
            ep.site,
            false,
            "",
          );
          continue;
        }
        cand.check(
          ch.rule,
          `${ep.key}:${ch.required.join("|")}`,
          ep.site,
          !covered,
          `Endpoint ${ep.label} is not covered by required stage [${ch.required.join(" | ")}]`,
        );
      }
    }
  }
}

export function scanConsumerComposition(
  lang: Language,
  consumer: string,
  policy: Policy | undefined,
): { findings: CompositionFinding[]; gaps: CompositionGap[] } {
  const comp: CompositionPolicy | undefined = policy?.composition;
  if (!comp || comp.enforce === "off") return { findings: [], gaps: [] };
  const graph = buildCompositionGraph(lang, {
    stages: comp.stages,
    bindings: comp.bindings,
    layerOrder: comp.layerOrder,
  });
  const checks: CompositionCheckSpec[] = comp.checks.map((ch) =>
    ch.kind === "sequence"
      ? {
          kind: "sequence",
          id: ch.id,
          before: ch.before,
          after: ch.after,
          scope: ch.scope ?? "all",
          message: ch.message,
        }
      : {
          kind: "coverage",
          id: ch.id,
          required: ch.required,
          exempt: ch.exempt ?? [],
          excludePaths: ch.excludePaths ?? [],
          methods: ch.methods ?? [],
          message: ch.message,
        },
  );
  return evaluateCompositionChecks(consumer, graph, checks, comp.enforce);
}
