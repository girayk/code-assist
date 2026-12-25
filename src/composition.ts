import ts from "typescript";
import { Language, Place, place, relative, unbox, walk } from "./language";
import { append, type Context } from "./model";
import type { Pack, Rule } from "./pack";
import type { Policy } from "./policy";
import type {
  CallSequenceBinding,
  CompositionDecoratorMatcher,
  CompositionOrigin,
  CompositionPolicy,
  CompositionStageMatcher,
  DecoratorBinding,
} from "./composition-schema";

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

type CompiledStageMatcher = {
  tag: string;
  origins: { from: string; name: string }[];
  names: Set<string>;
  regex?: RegExp;
  decorators: CompositionDecoratorMatcher[];
};

type StageUse = {
  tags: string[];
  label: string;
  site: Place;
  layer: string;
  scopeRank: number;
  order: number;
  pathPrefix?: string;
};

type EndpointNode = {
  key: string;
  label: string;
  method: string;
  path: string;
  site: Place;
  stages: StageUse[];
  unresolved: { site: Place; reason: string }[];
};

type PipelineNode = {
  key: string;
  label: string;
  site: Place;
  stages: StageUse[];
  unresolved: { site: Place; reason: string }[];
};

export type CompositionGraph = {
  endpoints: EndpointNode[];
  pipelines: PipelineNode[];
};

function compileStages(
  matchers: readonly CompositionStageMatcher[],
): CompiledStageMatcher[] {
  return matchers.map((m) => {
    let regex: RegExp | undefined;
    if (m.namePattern) {
      try {
        regex = new RegExp(m.namePattern);
      } catch {
        throw Error("Invalid stage namePattern regex: " + m.namePattern);
      }
    }
    return {
      tag: m.tag,
      origins: m.origins ?? [],
      names: new Set(m.names ?? []),
      regex,
      decorators: m.decorators ?? [],
    };
  });
}

function matchesOrigin(
  lang: Language,
  expr: ts.Expression,
  target: CompositionOrigin,
): boolean {
  const cur = unbox(expr);
  const dot = target.name.indexOf(".");
  if (dot === -1) {
    return lang.origin(cur) === `${target.from}#${target.name}`;
  }
  const base = target.name.slice(0, dot);
  const member = target.name.slice(dot + 1);
  return (
    ts.isPropertyAccessExpression(cur) &&
    cur.name.text === member &&
    lang.origin(unbox(cur.expression)) === `${target.from}#${base}`
  );
}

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

function exprLabel(expr: ts.Expression): string {
  const cur = unbox(expr);
  if (ts.isIdentifier(cur)) return cur.text;
  if (ts.isPropertyAccessExpression(cur)) return cur.name.text;
  if (ts.isCallExpression(cur)) return exprLabel(cur.expression);
  if (ts.isNewExpression(cur)) return exprLabel(cur.expression);
  return cur.getText().slice(0, 60);
}

function unwrapConstInit(
  lang: Language,
  expr: ts.Expression,
): ts.Expression {
  let cur = unbox(expr);
  for (let i = 0; i < 8 && ts.isIdentifier(cur); i++) {
    const decl = lang.declaration(cur);
    if (
      !decl ||
      !ts.isVariableDeclaration(decl) ||
      !decl.initializer ||
      !(decl.parent.flags & ts.NodeFlags.Const) ||
      lang.modified(decl)
    ) {
      break;
    }
    cur = unbox(decl.initializer);
  }
  return cur;
}

function classifySingleExpr(
  lang: Language,
  expr: ts.Expression,
  stages: readonly CompiledStageMatcher[],
): { tags: string[]; label: string } {
  const candidates: ts.Expression[] = [];
  const names = new Set<string>();
  const addNode = (node: ts.Expression) => {
    const u = unbox(node);
    candidates.push(u);
    if (ts.isIdentifier(u)) names.add(u.text);
    else if (ts.isPropertyAccessExpression(u)) {
      names.add(u.name.text);
      if (ts.isIdentifier(u.expression)) {
        names.add(`${u.expression.text}.${u.name.text}`);
      }
    }
  };

  let cur = unbox(expr);
  const label = exprLabel(cur);
  for (let hop = 0; hop < 6; hop++) {
    addNode(cur);
    if (ts.isNewExpression(cur) || ts.isCallExpression(cur)) {
      cur = unbox(cur.expression);
      continue;
    }
    if (ts.isIdentifier(cur)) {
      const next = unwrapConstInit(lang, cur);
      if (next !== cur) {
        cur = next;
        continue;
      }
    }
    break;
  }

  const tags: string[] = [];
  for (const matcher of stages) {
    let matched = false;
    if (
      matcher.origins.some((orig) =>
        candidates.some((c) => matchesOrigin(lang, c, orig)),
      )
    ) {
      matched = true;
    }
    if (!matched && matcher.names.size) {
      for (const n of names) {
        if (matcher.names.has(n)) {
          matched = true;
          break;
        }
      }
    }
    if (!matched && matcher.regex) {
      for (const n of names) {
        if (matcher.regex.test(n)) {
          matched = true;
          break;
        }
      }
    }
    if (matched) tags.push(matcher.tag);
  }
  return { tags, label };
}

function expandStageExpressions(
  lang: Language,
  exprs: readonly ts.Expression[],
): { items: ts.Expression[]; unresolved: { site: Place; reason: string }[] } {
  const items: ts.Expression[] = [];
  const unresolved: { site: Place; reason: string }[] = [];
  const visit = (raw: ts.Expression, depth: number) => {
    if (depth > 6) {
      unresolved.push({
        site: place(raw),
        reason: "Stage expression nesting depth exceeded",
      });
      return;
    }
    const cur = unbox(raw);
    if (ts.isSpreadElement(cur)) {
      const target = unwrapConstInit(lang, cur.expression);
      if (ts.isArrayLiteralExpression(target)) {
        for (const el of target.elements) visit(el, depth + 1);
      } else {
        unresolved.push({
          site: place(cur),
          reason: "Dynamic spread in stage registration cannot be statically resolved",
        });
      }
      return;
    }
    if (ts.isArrayLiteralExpression(cur)) {
      for (const el of cur.elements) visit(el, depth + 1);
      return;
    }
    if (ts.isIdentifier(cur)) {
      const init = unwrapConstInit(lang, cur);
      if (ts.isArrayLiteralExpression(init)) {
        for (const el of init.elements) visit(el, depth + 1);
        return;
      }
    }
    items.push(cur);
  };
  for (const e of exprs) visit(e, 0);
  return { items, unresolved };
}

function normalizePath(p: string): string {
  const trimmed = p.trim();
  if (!trimmed || trimmed === "*") return trimmed;
  const cleaned = trimmed.replace(/\/+/g, "/").replace(/\/$/, "");
  if (!cleaned) return "/";
  return cleaned.startsWith("/") ? cleaned : "/" + cleaned;
}

function joinPaths(a: string, b: string): string {
  const na = a ? normalizePath(a) : "";
  const nb = b ? normalizePath(b) : "";
  if (!na || na === "/") return nb || "/";
  if (!nb || nb === "/") return na;
  return normalizePath(na + "/" + nb);
}

function prefixMatchesPath(prefix: string | undefined, fullPath: string): boolean {
  if (!prefix || prefix === "*" || prefix === "/*" || prefix === "/") return true;
  const normPath = normalizePath(fullPath || "/");
  const cleanPrefix = prefix.endsWith("/*")
    ? normalizePath(prefix.slice(0, -2))
    : prefix.endsWith("*")
      ? normalizePath(prefix.slice(0, -1))
      : normalizePath(prefix);
  if (!cleanPrefix || cleanPrefix === "/") return true;
  return normPath === cleanPrefix || normPath.startsWith(cleanPrefix + "/");
}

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

function sortStages(
  stages: readonly StageUse[],
  layerOrder?: readonly string[],
): StageUse[] {
  const rank = new Map<string, number>();
  if (layerOrder) {
    layerOrder.forEach((l, i) => rank.set(l, i));
  }
  const hasLayerOrder = rank.size > 0;
  return [...stages].sort((a, b) => {
    if (hasLayerOrder) {
      const ra = rank.get(a.layer) ?? Number.MAX_SAFE_INTEGER;
      const rb = rank.get(b.layer) ?? Number.MAX_SAFE_INTEGER;
      if (ra !== rb) return ra - rb;
    }
    return a.scopeRank - b.scopeRank || a.order - b.order;
  });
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
