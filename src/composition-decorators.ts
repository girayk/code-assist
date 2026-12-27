import ts from "typescript";
import { Language, Place, place, unbox, walk } from "./language";
import { append } from "./model";
import type {
  CompositionDecoratorMatcher,
  DecoratorBinding,
} from "./composition-schema";
import {
  type StageUse,
  type EndpointNode,
  type PipelineNode,
  joinPaths,
  sortStages,
} from "./composition-graph";
import {
  type CompiledStageMatcher,
  matchesOrigin,
  exprLabel,
  classifySingleExpr,
  expandStageExpressions,
} from "./composition-stages";

function matchesDecoratorMatcher(
  lang: Language,
  dec: ts.Decorator,
  matcher: CompositionDecoratorMatcher,
): boolean {
  const raw = unbox(dec.expression);
  const callee = ts.isCallExpression(raw) ? unbox(raw.expression) : raw;
  if (matcher.from) {
    return matchesOrigin(lang, callee, {
      from: matcher.from,
      name: matcher.name,
    });
  }
  if (ts.isIdentifier(callee)) return callee.text === matcher.name;
  if (ts.isPropertyAccessExpression(callee))
    return callee.name.text === matcher.name;
  return false;
}

function decoratorArgs(dec: ts.Decorator): readonly ts.Expression[] {
  const raw = unbox(dec.expression);
  return ts.isCallExpression(raw) ? raw.arguments : [];
}

function firstStringArg(args: readonly ts.Expression[]): string | undefined {
  if (!args.length) return undefined;
  const first = unbox(args[0]);
  if (ts.isStringLiteralLike(first)) return first.text;
  return undefined;
}

function collectDecoratorComposition(
  lang: Language,
  binding: DecoratorBinding,
  stages: readonly CompiledStageMatcher[],
  layerOrder?: readonly string[],
): { endpoints: EndpointNode[]; pipelines: PipelineNode[] } {
  const globalStages: StageUse[] = [];
  const globalUnresolved: { site: Place; reason: string }[] = [];
  let seq = 0;

  const globalCallMap = new Map(
    (binding.globalCalls ?? []).map((g) => [g.method, g]),
  );

  // 1. Collect globalCalls & globalTokens
  if (globalCallMap.size > 0 || binding.globalTokens?.length) {
    for (const sf of lang.sources) {
      walk(sf, (node) => {
        lang.tick();
        if (
          globalCallMap.size > 0 &&
          ts.isCallExpression(node) &&
          ts.isPropertyAccessExpression(unbox(node.expression))
        ) {
          const pa = unbox(node.expression) as ts.PropertyAccessExpression;
          const spec = globalCallMap.get(pa.name.text);
          if (spec) {
            const expanded = expandStageExpressions(lang, node.arguments);
            append(globalUnresolved, expanded.unresolved);
            for (const expr of expanded.items) {
              const { tags, label } = classifySingleExpr(lang, expr, stages);
              globalStages.push({
                tags,
                label,
                site: place(expr),
                layer: spec.layer ?? "global",
                scopeRank: 0,
                order: ++seq,
              });
            }
          }
        }
        if (binding.globalTokens?.length && ts.isObjectLiteralExpression(node)) {
          let provideProp: ts.PropertyAssignment | undefined;
          let targetProp: ts.PropertyAssignment | undefined;
          let factoryProp: ts.PropertyAssignment | undefined;
          for (const prop of node.properties) {
            if (
              !ts.isPropertyAssignment(prop) ||
              (!ts.isIdentifier(prop.name) && !ts.isStringLiteralLike(prop.name))
            )
              continue;
            const pname = prop.name.text;
            if (pname === "provide") provideProp = prop;
            else if (
              pname === "useClass" ||
              pname === "useExisting" ||
              pname === "useValue"
            )
              targetProp = prop;
            else if (pname === "useFactory") factoryProp = prop;
          }
          if (provideProp) {
            const pExpr = unbox(provideProp.initializer);
            const matchedTok = binding.globalTokens.find((tok) =>
              tok.from
                ? matchesOrigin(lang, pExpr, { from: tok.from, name: tok.name })
                : ts.isIdentifier(pExpr) && pExpr.text === tok.name,
            );
            if (matchedTok) {
              if (targetProp) {
                const { tags, label } = classifySingleExpr(
                  lang,
                  targetProp.initializer,
                  stages,
                );
                globalStages.push({
                  tags,
                  label,
                  site: place(targetProp.initializer),
                  layer: matchedTok.layer ?? "global",
                  scopeRank: 0,
                  order: ++seq,
                });
              } else if (factoryProp) {
                globalUnresolved.push({
                  site: place(factoryProp),
                  reason: `Global stage provider (${matchedTok.name}) uses useFactory and cannot be statically classified`,
                });
              }
            }
          }
        }
      });
    }
  }

  const collectNodeDecorators = (
    node: ts.HasDecorators,
    scopeRank: number,
  ): {
    stages: StageUse[];
    unresolved: { site: Place; reason: string }[];
  } => {
    const out: StageUse[] = [];
    const unresolved: { site: Place; reason: string }[] = [];
    const decs = ts.getDecorators(node) ?? [];
    for (const dec of decs) {
      // Stage decorators with arguments (e.g. @UseGuards(AuthGuard, RolesGuard))
      const stageDec = binding.stageDecorators.find((sd) =>
        matchesDecoratorMatcher(lang, dec, sd),
      );
      if (stageDec) {
        const expanded = expandStageExpressions(lang, decoratorArgs(dec));
        append(unresolved, expanded.unresolved);
        for (const expr of expanded.items) {
          const { tags, label } = classifySingleExpr(lang, expr, stages);
          out.push({
            tags,
            label,
            site: place(expr),
            layer: stageDec.layer ?? "decorator",
            scopeRank,
            order: ++seq,
          });
        }
      }
      // Explicit marker decorators (e.g. @Public() -> "public")
      for (const md of binding.markerDecorators ?? []) {
        if (matchesDecoratorMatcher(lang, dec, md)) {
          out.push({
            tags: [md.tag],
            label: `@${md.name}`,
            site: place(dec),
            layer: md.layer ?? "marker",
            scopeRank,
            order: ++seq,
          });
        }
      }
      // Stage matchers declaring decorator patterns
      for (const sm of stages) {
        if (
          sm.decorators.length &&
          sm.decorators.some((dm) => matchesDecoratorMatcher(lang, dec, dm))
        ) {
          out.push({
            tags: [sm.tag],
            label: `@${exprLabel(dec.expression)}`,
            site: place(dec),
            layer: "marker",
            scopeRank,
            order: ++seq,
          });
        }
      }
    }
    return { stages: out, unresolved };
  };

  const endpoints: EndpointNode[] = [];
  const pipelines: PipelineNode[] = [];
  if (globalStages.length > 0) {
    pipelines.push({
      key: `global:decorators`,
      label: "Global stage pipeline",
      site: globalStages[0].site,
      stages: sortStages(globalStages, layerOrder),
      unresolved: [...globalUnresolved],
    });
  }

  for (const sf of lang.sources) {
    walk(sf, (node) => {
      lang.tick();
      if (!ts.isClassDeclaration(node)) return;
      const classDecs = ts.getDecorators(node) ?? [];
      let containerPath = "";
      if (binding.containers?.length) {
        const containerDec = classDecs.find((d) =>
          binding.containers!.some((c) => matchesDecoratorMatcher(lang, d, c)),
        );
        if (!containerDec) return;
        containerPath = firstStringArg(decoratorArgs(containerDec)) ?? "";
      }
      const className = node.name?.text ?? "(anonymous)";
      const classStages = collectNodeDecorators(node, 1);

      for (const member of node.members) {
        if (!ts.isMethodDeclaration(member)) continue;
        const mDecs = ts.getDecorators(member) ?? [];
        const epDec = mDecs.find((d) =>
          binding.endpoints.some((ep) => matchesDecoratorMatcher(lang, d, ep)),
        );
        if (!epDec) continue;
        const epMatcher = binding.endpoints.find((ep) =>
          matchesDecoratorMatcher(lang, epDec, ep),
        )!;
        const methodPath = firstStringArg(decoratorArgs(epDec)) ?? "";
        const fullPath = joinPaths(containerPath, methodPath);
        const methodName =
          ts.isIdentifier(member.name) || ts.isStringLiteralLike(member.name)
            ? member.name.text
            : "(method)";
        const mStages = collectNodeDecorators(member, 2);
        const p = place(member);
        const effective = sortStages(
          [...globalStages, ...classStages.stages, ...mStages.stages],
          layerOrder,
        );
        endpoints.push({
          key: `dec:${p.file}:${className}.${methodName}:${epMatcher.name}`,
          label: `${className}.${methodName} (${epMatcher.name.toUpperCase()} ${fullPath})`,
          method: epMatcher.name.toLowerCase(),
          path: fullPath,
          site: p,
          stages: effective,
          unresolved: [
            ...globalUnresolved,
            ...classStages.unresolved,
            ...mStages.unresolved,
          ],
        });
      }
    });
  }

  return { endpoints, pipelines };
}

export { collectDecoratorComposition };
