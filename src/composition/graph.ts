import { Place } from "../language";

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

export {
  type StageUse,
  type EndpointNode,
  type PipelineNode,
  joinPaths,
  prefixMatchesPath,
  sortStages,
};
