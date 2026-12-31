import { Files, Language } from "../language";
import { Pack } from "../pack";
import { append, hash } from "../model";
import {
  assembleProjectMap,
  indexConsumerMap,
  isEligibleMapSource,
} from "../project-map";
import type { MapRecord, ProjectMap } from "../map-store";
import type { MapConfig } from "../policy";
import { byOwner, consumers, StopError, unchecked } from "../packages";
import { defaultBudget } from "./inputs";

type MapOptions = {
  packRelease?: string;
  budget?: number;
  packsForConsumer?: (consumer: string) => readonly Pack[];
  revisionKey?: (pack: Pack) => string;
  packs?: readonly Pack[];
  mapConfig?: MapConfig;
};

function selection(options: MapOptions, consumer: string) {
  const packs = options.packsForConsumer
    ? options.packsForConsumer(consumer)
    : (options.packs ?? []);
  const packDigest = options.packsForConsumer
    ? hash(
        JSON.stringify([
          packs.map((p) => options.revisionKey?.(p) ?? p),
          options.mapConfig,
        ]),
      )
    : undefined;
  return { packs, packDigest };
}

export function buildProjectMap(
  files: Files,
  options: MapOptions = {},
): ProjectMap {
  const names = Object.keys(files).sort();
  const manifests = consumers(files, names);
  const roots = [...manifests.keys()].sort((a, b) => b.length - a.length);
  const own = byOwner(roots, names);
  const records: MapRecord[] = [];
  for (const consumer of roots) {
    if (unchecked(files, consumer)) continue;
    const { packs, packDigest } = selection(options, consumer);
    const paths = own.get(consumer)!;
    let remaining = options.budget ?? defaultBudget(files, paths);
    const tick = () => {
      if (--remaining < 0) throw new StopError("Analysis budget exceeded");
    };
    const lang = new Language(files, consumer, paths, tick, false);
    append(
      records,
      indexConsumerMap(
        lang,
        consumer,
        paths,
        files,
        packs,
        options.mapConfig,
        packDigest,
      ),
    );
  }
  return assembleProjectMap(records, options.packRelease);
}

export function updateProjectMapIncremental(
  files: Files,
  existing: ProjectMap | undefined,
  options: MapOptions = {},
): { map: ProjectMap; changed: boolean; updatedConsumers: string[] } {
  if (!existing) {
    const map = buildProjectMap(files, options);
    const updatedConsumers = [
      ...new Set(map.records.map((r) => r.consumer)),
    ].sort();
    return { map, changed: true, updatedConsumers };
  }
  const names = Object.keys(files).sort();
  const manifests = consumers(files, names);
  const roots = [...manifests.keys()].sort((a, b) => b.length - a.length);
  const own = byOwner(roots, names);
  const rootSet = new Set(roots);

  const priorFilesByConsumer = new Map<string, Map<string, string>>();
  const priorRecordsByConsumer = new Map<string, MapRecord[]>();
  for (const rec of existing.records) {
    let list = priorRecordsByConsumer.get(rec.consumer);
    if (!list) {
      list = [];
      priorRecordsByConsumer.set(rec.consumer, list);
    }
    list.push(rec);
    if (rec.kind === "file") {
      let fm = priorFilesByConsumer.get(rec.consumer);
      if (!fm) {
        fm = new Map();
        priorFilesByConsumer.set(rec.consumer, fm);
      }
      fm.set(rec.file, rec.sha256);
    }
  }

  let changed =
    (existing.meta.packRelease ?? undefined) !==
    (options.packRelease ?? undefined);
  for (const oldConsumer of priorRecordsByConsumer.keys()) {
    if (!rootSet.has(oldConsumer)) changed = true;
  }

  const nextRecords: MapRecord[] = [];
  const updatedConsumers: string[] = [];
  for (const consumer of roots) {
    if (unchecked(files, consumer)) {
      if (priorRecordsByConsumer.has(consumer)) changed = true;
      continue;
    }
    const { packs, packDigest } = selection(options, consumer);
    const paths = own.get(consumer)!;
    const eligible = paths.filter(isEligibleMapSource);
    const priorFiles =
      priorFilesByConsumer.get(consumer) ?? new Map<string, string>();
    let dirty =
      eligible.length !== priorFiles.size ||
      (!options.packsForConsumer &&
        existing.meta.packRelease !== options.packRelease) ||
      !!priorRecordsByConsumer
        .get(consumer)
        ?.some((r) => r.kind === "file" && r.packDigest !== packDigest);
    if (!dirty) {
      for (const f of eligible) {
        if (priorFiles.get(f) !== hash(files[f] ?? "")) {
          dirty = true;
          break;
        }
      }
    }
    if (!dirty) {
      append(nextRecords, priorRecordsByConsumer.get(consumer) ?? []);
      continue;
    }
    changed = true;
    updatedConsumers.push(consumer);
    let remaining = options.budget ?? defaultBudget(files, paths);
    const tick = () => {
      if (--remaining < 0) throw new StopError("Analysis budget exceeded");
    };
    const lang = new Language(files, consumer, paths, tick, false);
    append(
      nextRecords,
      indexConsumerMap(
        lang,
        consumer,
        paths,
        files,
        packs,
        options.mapConfig,
        packDigest,
      ),
    );
  }

  if (!changed) {
    return { map: existing, changed: false, updatedConsumers: [] };
  }
  return {
    map: assembleProjectMap(nextRecords, options.packRelease),
    changed: true,
    updatedConsumers: updatedConsumers.sort(),
  };
}
