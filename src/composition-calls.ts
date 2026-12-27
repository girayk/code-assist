import ts from "typescript";
import { Language, Place, place, relative, unbox, walk } from "./language";
import { append } from "./model";
import type { CallSequenceBinding } from "./composition-schema";
import {
  type StageUse,
  type EndpointNode,
  type PipelineNode,
  joinPaths,
  prefixMatchesPath,
  sortStages,
} from "./composition-graph";
import {
  type CompiledStageMatcher,
  matchesOrigin,
  exprLabel,
  classifySingleExpr,
  expandStageExpressions,
} from "./composition-stages";

function receiverIdentity(lang: Language, expr: ts.Expression): string | undefined {
  const cur = unbox(expr);
  if (ts.isIdentifier(cur)) {
    const decl = lang.declaration(cur);
    if (decl) {
      const sf = decl.getSourceFile();
      return `decl:${relative(sf)}:${decl.getStart(sf)}`;
    }
    return `id:${relative(cur)}:${cur.text}`;
  }
  if (ts.isPropertyAccessExpression(cur)) {
    const base = receiverIdentity(lang, cur.expression);
    if (base) return `${base}.${cur.name.text}`;
  }
  return undefined;
}

function collectCallSequence(
  lang: Language,
  binding: CallSequenceBinding,
  stages: readonly CompiledStageMatcher[],
  layerOrder?: readonly string[],
): { endpoints: EndpointNode[]; pipelines: PipelineNode[] } {
  const stageMethodMap = new Map(
    (binding.stageMethods ?? []).map((m) => [m.name, m]),
  );
  const endpointMethodMap = new Map(
    (binding.endpointMethods ?? []).map((m) => [m.name, m]),
  );
  const mountMethodMap = new Map(
    (binding.mountMethods ?? []).map((m) => [m.name, m]),
  );

  // Track receivers created by factories (if specified)
  const trackedReceivers = new Set<string>();
  const requireFactory = Boolean(binding.factories?.length);
  if (requireFactory) {
    for (const sf of lang.sources) {
      walk(sf, (node) => {
        lang.tick();
        if (
          ts.isVariableDeclaration(node) &&
          ts.isIdentifier(node.name) &&
          node.initializer
        ) {
          let init = unbox(node.initializer);
          if (ts.isAwaitExpression(init)) init = unbox(init.expression);
          if (ts.isCallExpression(init) || ts.isNewExpression(init)) {
            const matched = binding.factories!.some((f) =>
              matchesOrigin(lang, init.expression, f),
            );
            if (matched) {
              trackedReceivers.add(
                `decl:${relative(sf)}:${node.getStart(sf)}`,
              );
            }
          }
        }
      });
    }
  }

  type ReceiverState = {
    key: string;
    label: string;
    site: Place;
    stages: StageUse[];
    unresolved: { site: Place; reason: string }[];
    endpoints: {
      key: string;
      label: string;
      method: string;
      path: string;
      site: Place;
      order: number;
      stages: StageUse[];
      unresolved: { site: Place; reason: string }[];
    }[];
  };
  type MountEdge = {
    parent: string;
    child: string;
    prefix: string;
    order: number;
  };

  const receivers = new Map<string, ReceiverState>();
  const potentialMounts: MountEdge[] = [];
  const pipelines: PipelineNode[] = [];
  let seq = 0;

  const ensureReceiver = (key: string, label: string, site: Place): ReceiverState => {
    let st = receivers.get(key);
    if (!st) {
      st = { key, label, site, stages: [], unresolved: [], endpoints: [] };
      receivers.set(key, st);
    }
    return st;
  };

  const isTracked = (key: string | undefined): key is string =>
    Boolean(key && (!requireFactory || trackedReceivers.has(key)));

  for (const sf of lang.sources) {
    walk(sf, (node) => {
      lang.tick();
      if (!ts.isCallExpression(node)) return;
      const callee = unbox(node.expression);

      // 1. Standalone pipeline calls (e.g. sequence(a, b, c))
      for (const sc of binding.standaloneCalls ?? []) {
        const matched = sc.from
          ? matchesOrigin(lang, callee, { from: sc.from, name: sc.name })
          : ts.isIdentifier(callee)
            ? callee.text === sc.name
            : ts.isPropertyAccessExpression(callee) &&
              callee.name.text === sc.name;
        if (!matched) continue;
        const p = place(node);
        const expanded = expandStageExpressions(lang, node.arguments);
        const used: StageUse[] = expanded.items.map((expr) => {
          const { tags, label } = classifySingleExpr(lang, expr, stages);
          return {
            tags,
            label,
            site: place(expr),
            layer: sc.layer ?? "stage",
            scopeRank: 0,
            order: ++seq,
          };
        });
        pipelines.push({
          key: `pipeline:${p.file}:${p.line}:${sc.name}:${seq}`,
          label: `${sc.name}(${p.file}:${p.line})`,
          site: p,
          stages: sortStages(used, layerOrder),
          unresolved: expanded.unresolved,
        });
      }

      if (!ts.isPropertyAccessExpression(callee)) return;
      const methodName = callee.name.text;
      const recvKey = receiverIdentity(lang, callee.expression);
      if (!isTracked(recvKey)) return;
      const recv = ensureReceiver(
        recvKey,
        exprLabel(callee.expression),
        place(node),
      );

      // 2. Mount calls (e.g. app.use("/api", apiRouter))
      const mountSpec = mountMethodMap.get(methodName);
      if (mountSpec && node.arguments.length > 0) {
        let prefix = "";
        let startIdx = 0;
        if (mountSpec.pathArg !== undefined && node.arguments[mountSpec.pathArg]) {
          const maybePath = unbox(node.arguments[mountSpec.pathArg]);
          if (ts.isStringLiteralLike(maybePath)) {
            prefix = maybePath.text;
            startIdx = mountSpec.pathArg + 1;
          }
        }
        const mountOrder = ++seq;
        for (let i = startIdx; i < node.arguments.length; i++) {
          const arg = node.arguments[i];
          const childKey = receiverIdentity(lang, arg);
          if (childKey && childKey !== recvKey) {
            potentialMounts.push({
              parent: recvKey,
              child: childKey,
              prefix,
              order: mountOrder,
            });
          }
        }
      }

      // 3. Stage registration calls (e.g. app.use(...), app.addHook('onRequest', ...))
      const stageSpec = stageMethodMap.get(methodName);
      if (stageSpec) {
        let layer = stageSpec.layer ?? "middleware";
        let start = stageSpec.argStart ?? 0;
        let pathPrefix: string | undefined;
        let skip = false;
        if (stageSpec.hookArg) {
          const hArg = node.arguments[stageSpec.hookArg.index];
          const hVal = hArg ? unbox(hArg) : undefined;
          if (
            !hVal ||
            !ts.isStringLiteralLike(hVal) ||
            !stageSpec.hookArg.values.includes(hVal.text)
          ) {
            skip = true;
          } else {
            layer = hVal.text;
            start = Math.max(start, stageSpec.hookArg.index + 1);
          }
        }
        if (!skip && stageSpec.pathPrefixArg !== undefined) {
          const pArg = node.arguments[stageSpec.pathPrefixArg];
          const pVal = pArg ? unbox(pArg) : undefined;
          if (pVal && ts.isStringLiteralLike(pVal)) {
            pathPrefix = pVal.text;
            start = Math.max(start, stageSpec.pathPrefixArg + 1);
          }
        }
        if (!skip) {
          const rawArgs = node.arguments.slice(start);
          const expanded = expandStageExpressions(lang, rawArgs);
          append(recv.unresolved, expanded.unresolved);
          for (const expr of expanded.items) {
            const { tags, label } = classifySingleExpr(lang, expr, stages);
            recv.stages.push({
              tags,
              label,
              site: place(expr),
              layer,
              scopeRank: 0,
              order: ++seq,
              ...(pathPrefix ? { pathPrefix } : {}),
            });
          }
        }
      }

      // 4. Endpoint registration calls (e.g. app.get("/users", auth, handler))
      const epSpec = endpointMethodMap.get(methodName);
      if (epSpec) {
        const epOrder = ++seq;
        const p = place(node);
        let routePath = "";
        let httpMethod = (epSpec.method ?? methodName).toLowerCase();
        const epStageExprs: { expr: ts.Expression; layer: string }[] = [];

        if (epSpec.optionsArg !== undefined && node.arguments[epSpec.optionsArg]) {
          const opt = unbox(node.arguments[epSpec.optionsArg]);
          if (ts.isObjectLiteralExpression(opt)) {
            for (const prop of opt.properties) {
              if (
                !ts.isPropertyAssignment(prop) ||
                (!ts.isIdentifier(prop.name) && !ts.isStringLiteralLike(prop.name))
              )
                continue;
              const pname = prop.name.text;
              const pval = unbox(prop.initializer);
              if ((pname === "url" || pname === "path") && ts.isStringLiteralLike(pval)) {
                routePath = pval.text;
              } else if (pname === "method" && ts.isStringLiteralLike(pval)) {
                httpMethod = pval.text.toLowerCase();
              } else if (epSpec.optionsStageFields?.includes(pname)) {
                epStageExprs.push({ expr: prop.initializer, layer: pname });
              }
            }
          }
        }
        if (epSpec.pathArg !== undefined && node.arguments[epSpec.pathArg]) {
          const pVal = unbox(node.arguments[epSpec.pathArg]);
          if (ts.isStringLiteralLike(pVal)) routePath = pVal.text;
        }
        const startIdx =
          epSpec.pathArg !== undefined ? epSpec.pathArg + 1 : 0;
        const endIdx =
          epSpec.handlerPosition === "none"
            ? node.arguments.length
            : Math.max(startIdx, node.arguments.length - 1);
        for (let i = startIdx; i < endIdx; i++) {
          if (i === epSpec.optionsArg) continue;
          const a = unbox(node.arguments[i]);
          if (ts.isObjectLiteralExpression(a)) continue;
          epStageExprs.push({ expr: a, layer: "endpoint" });
        }

        const epStages: StageUse[] = [];
        const epUnresolved: { site: Place; reason: string }[] = [];
        for (const item of epStageExprs) {
          const expanded = expandStageExpressions(lang, [item.expr]);
          append(epUnresolved, expanded.unresolved);
          for (const expr of expanded.items) {
            const { tags, label } = classifySingleExpr(lang, expr, stages);
            epStages.push({
              tags,
              label,
              site: place(expr),
              layer: item.layer,
              scopeRank: 2,
              order: ++seq,
            });
          }
        }
        recv.endpoints.push({
          key: `ep:${p.file}:${p.line}:${httpMethod}:${routePath}`,
          label: `${httpMethod.toUpperCase()} ${routePath || "(route)"}`,
          method: httpMethod,
          path: routePath,
          site: p,
          order: epOrder,
          stages: epStages,
          unresolved: epUnresolved,
        });
      }
    });
  }

  // Resolve mount edges after all files have been walked (file-order independent)
  const mountsByChild = new Map<string, MountEdge[]>();
  for (const m of potentialMounts) {
    if (!receivers.has(m.child)) continue;
    let list = mountsByChild.get(m.child);
    if (!list) {
      list = [];
      mountsByChild.set(m.child, list);
    }
    list.push(m);
  }

  const endpoints: EndpointNode[] = [];
  for (const recv of receivers.values()) {
    if (recv.stages.length > 0) {
      pipelines.push({
        key: `recv:${recv.key}`,
        label: `${recv.label} pipeline (${recv.site.file}:${recv.site.line})`,
        site: recv.site,
        stages: sortStages(recv.stages, layerOrder),
        unresolved: [...recv.unresolved],
      });
    }
    for (const ep of recv.endpoints) {
      const inherited: StageUse[] = [];
      const inheritedUnresolved: { site: Place; reason: string }[] = [
        ...recv.unresolved,
        ...ep.unresolved,
      ];
      let fullPath = ep.path;
      const visited = new Set<string>([recv.key]);
      const collectAncestors = (
        childKey: string,
        childPath: string,
        depth: number,
      ) => {
        if (depth > 16) return;
        for (const edge of mountsByChild.get(childKey) ?? []) {
          if (visited.has(edge.parent)) continue;
          visited.add(edge.parent);
          const mountedPath = joinPaths(edge.prefix, childPath);
          fullPath = mountedPath;
          const parent = receivers.get(edge.parent);
          if (parent) {
            append(inheritedUnresolved, parent.unresolved);
            for (const s of parent.stages) {
              if (s.order < edge.order && prefixMatchesPath(s.pathPrefix, mountedPath)) {
                inherited.push({ ...s, scopeRank: 0 });
              }
            }
          }
          collectAncestors(edge.parent, mountedPath, depth + 1);
        }
      };
      collectAncestors(recv.key, ep.path, 0);
      for (const s of recv.stages) {
        if (s.order < ep.order && prefixMatchesPath(s.pathPrefix, ep.path)) {
          inherited.push({ ...s, scopeRank: 1 });
        }
      }
      const effective = sortStages([...inherited, ...ep.stages], layerOrder);
      endpoints.push({
        key: ep.key,
        label: `${ep.method.toUpperCase()} ${fullPath || "(route)"}`,
        method: ep.method,
        path: fullPath,
        site: ep.site,
        stages: effective,
        unresolved: inheritedUnresolved,
      });
    }
  }

  return { endpoints, pipelines };
}

export { collectCallSequence };
