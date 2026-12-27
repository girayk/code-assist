import type { MapRecord } from "./map-store-records";

export type MapQuery = {
  entity?: string;
  container?: string;
  verb?: string;
  consumer?: string;
  kind?: MapRecord["kind"];
  file?: string;
  name?: string;
  limit?: number;
};

export function queryMap(
  records: readonly MapRecord[],
  filter: MapQuery,
): { total: number; results: MapRecord[] } {
  const entity = filter.entity?.toLowerCase();
  const container = filter.container?.toLowerCase();
  const verb = filter.verb?.toLowerCase();
  const file = filter.file;
  const name = filter.name?.toLowerCase();
  const matched: MapRecord[] = [];
  for (const r of records) {
    if (filter.consumer !== undefined && r.consumer !== filter.consumer) continue;
    if (filter.kind && r.kind !== filter.kind) continue;
    if (file && !r.file.includes(file)) continue;
    if (entity) {
      let ok = false;
      if (r.kind === "entity") {
        ok =
          r.name.toLowerCase() === entity ||
          r.singular.toLowerCase() === entity ||
          r.plural.toLowerCase() === entity;
      } else if (r.kind === "repository") {
        ok = r.owner?.toLowerCase() === entity;
      } else if (r.kind === "method") {
        ok =
          r.owner?.toLowerCase() === entity ||
          r.returns.entity?.toLowerCase() === entity;
      }
      if (!ok) continue;
    }
    if (container) {
      const ok =
        (r.kind === "method" &&
          !!r.container &&
          r.container.toLowerCase().includes(container)) ||
        (r.kind === "repository" && r.name.toLowerCase().includes(container));
      if (!ok) continue;
    }
    if (verb) {
      if (r.kind !== "method" || r.verb?.toLowerCase() !== verb) continue;
    }
    if (name) {
      if (r.kind === "file" || !r.name.toLowerCase().includes(name)) continue;
    }
    matched.push(r);
  }
  const limit =
    filter.limit !== undefined && filter.limit > 0
      ? Math.min(filter.limit, 1000)
      : 50;
  return { total: matched.length, results: matched.slice(0, limit) };
}

export function summarizeMapRecords(records: readonly MapRecord[]) {
  const counts = { total: records.length, files: 0, entities: 0, repositories: 0, methods: 0 };
  for (const r of records) {
    if (r.kind === "file") counts.files++;
    else if (r.kind === "entity") counts.entities++;
    else if (r.kind === "repository") counts.repositories++;
    else if (r.kind === "method") counts.methods++;
  }
  return counts;
}
