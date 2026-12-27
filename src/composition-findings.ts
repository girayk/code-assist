import { Place } from "./language";
import { append } from "./model";
import type { Rule } from "./pack";
import {
  type StageUse,
  type CompositionGraph,
  prefixMatchesPath,
} from "./composition-graph";

export type CompositionCheckSpec =
  | {
      kind: "sequence";
      id: string;
      before: string;
      after: string;
      scope: "all" | "endpoints" | "pipelines";
      message?: string;
      rule?: Rule;
    }
  | {
      kind: "coverage";
      id: string;
      required: string[];
      exempt: string[];
      excludePaths: string[];
      methods: string[];
      message?: string;
      rule?: Rule;
    };

export type CompositionFinding = {
  consumer: string;
  rule: string;
  enforce: "ask" | "deny";
  file: string;
  line: number;
  subject: string;
  message: string;
  related?: { file: string; line: number; label: string }[];
};

export type CompositionGap = {
  consumer: string;
  rule: string;
  file: string;
  line: number;
  reason: string;
};

function evaluateCompositionChecks(
  consumer: string,
  graph: CompositionGraph,
  checks: readonly CompositionCheckSpec[],
  enforce: "ask" | "deny",
): { findings: CompositionFinding[]; gaps: CompositionGap[] } {
  const findings: CompositionFinding[] = [];
  const gaps: CompositionGap[] = [];

  for (const check of checks) {
    if (check.kind === "sequence") {
      const targets: { key: string; label: string; site: Place; stages: StageUse[] }[] = [];
      if (check.scope === "all" || check.scope === "pipelines") {
        append(targets, graph.pipelines);
      }
      if (check.scope === "all" || check.scope === "endpoints") {
        append(targets, graph.endpoints);
      }
      const seenPairs = new Set<string>();
      for (const target of targets) {
        const firstBefore = target.stages.findIndex((s) =>
          s.tags.includes(check.before),
        );
        const firstAfter = target.stages.findIndex((s) =>
          s.tags.includes(check.after),
        );
        if (firstBefore === -1 || firstAfter === -1) continue;
        if (firstAfter < firstBefore) {
          const afterStage = target.stages[firstAfter];
          const beforeStage = target.stages[firstBefore];
          const pairKey = `${afterStage.site.file}:${afterStage.site.line}->${beforeStage.site.file}:${beforeStage.site.line}`;
          if (seenPairs.has(pairKey)) continue;
          seenPairs.add(pairKey);
          findings.push({
            consumer,
            rule: check.id,
            enforce,
            file: afterStage.site.file,
            line: afterStage.site.line,
            subject: `${target.key}:${check.before}:${check.after}`,
            message:
              check.message ??
              `Stage "${check.after}" (${afterStage.label}) runs before required stage "${check.before}" (${beforeStage.label}) in ${target.label}. Reorder stages so "${check.before}" runs first.`,
            related: [
              {
                file: beforeStage.site.file,
                line: beforeStage.site.line,
                label: `Stage "${check.before}" (${beforeStage.label})`,
              },
            ],
          });
        }
      }
    } else if (check.kind === "coverage") {
      const methodSet = check.methods.length
        ? new Set(check.methods.map((m) => m.toLowerCase()))
        : undefined;
      for (const ep of graph.endpoints) {
        if (methodSet && !methodSet.has(ep.method.toLowerCase())) continue;
        if (
          check.excludePaths.some((ex) => prefixMatchesPath(ex, ep.path))
        ) {
          continue;
        }
        const tags = new Set(ep.stages.flatMap((s) => s.tags));
        if (check.exempt.some((ex) => tags.has(ex))) continue;
        if (check.required.some((req) => tags.has(req))) continue;
        if (ep.unresolved.length > 0) {
          gaps.push({
            consumer,
            rule: check.id,
            file: ep.unresolved[0].site.file,
            line: ep.unresolved[0].site.line,
            reason: `${ep.label}: ${ep.unresolved[0].reason}`,
          });
          continue;
        }
        findings.push({
          consumer,
          rule: check.id,
          enforce,
          file: ep.site.file,
          line: ep.site.line,
          subject: `${ep.key}:${check.required.join("|")}`,
          message:
            check.message ??
            `Endpoint ${ep.label} is not covered by required stage [${check.required.join(" | ")}]${check.exempt.length ? ` (or exempt marker [${check.exempt.join(" | ")}])` : ""}.`,
        });
      }
    }
  }

  return { findings, gaps };
}

export function diffCompositionFindings(
  before: readonly CompositionFinding[],
  after: readonly CompositionFinding[],
): CompositionFinding[] {
  const key = (f: CompositionFinding) =>
    JSON.stringify([f.consumer, f.rule, f.subject]);
  const counts = new Map<string, number>();
  for (const f of before) counts.set(key(f), (counts.get(key(f)) ?? 0) + 1);
  const added: CompositionFinding[] = [];
  for (const f of after) {
    const k = key(f);
    const n = counts.get(k) ?? 0;
    if (n > 0) counts.set(k, n - 1);
    else added.push(f);
  }
  return added;
}

export { evaluateCompositionChecks };
