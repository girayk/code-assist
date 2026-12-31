import { Files, Language } from "../language";
import { Pack } from "../pack";
import { append } from "../model";
import type { MapRecord } from "../map-store";
import type { Policy } from "../policy";
import { RawSqlFinding, scanConsumerRawSql } from "../raw-sql";
import { DtsFinding, DtsSource, scanConsumerDtsContracts } from "../dts";
import {
  CompositionFinding,
  CompositionGap,
  scanConsumerComposition,
} from "../composition";
import { byOwner, consumers, StopError, unchecked } from "../packages";
import { defaultBudget, type Prior, unaffected } from "./inputs";

export function scanPolicy(
  files: Files,
  packs: readonly Pack[],
  policy: Policy | undefined,
  options: {
    budget?: number;
    rootDir?: string;
    mapRecords?: readonly MapRecord[];
    packsForConsumer?: (consumer:string)=>readonly Pack[];
    includeRawSql?: boolean;
    includeDts?: boolean;
    includeComposition?: boolean;
    onlyFile?: string;
    // The findings that belong to the prior report.
    prior?: Prior & {
      rawSql: readonly RawSqlFinding[];
      composition: readonly CompositionFinding[];
    };
  } = {},
): {
  consumer?: string;
  rawSql: RawSqlFinding[];
  dts: { findings: DtsFinding[]; excludedMethods: Record<string, string[]> };
  composition: CompositionFinding[];
} {
  const rawSql: RawSqlFinding[] = [];
  const dtsFindings: DtsFinding[] = [];
  const excludedMethods: Record<string, string[]> = {};
  const composition: CompositionFinding[] = [];
  const wantRaw = Boolean(
    options.includeRawSql && policy?.rawSql && policy.rawSql.enforce !== "off",
  );
  const wantDts = Boolean(options.includeDts && options.rootDir && policy);
  const wantComp = Boolean(
    options.includeComposition &&
      policy?.composition &&
      policy.composition.enforce !== "off",
  );
  if (!wantRaw && !wantDts && !wantComp) {
    return {
      rawSql,
      dts: { findings: dtsFindings, excludedMethods },
      composition,
    };
  }
  const names = Object.keys(files).sort();
  const manifests = consumers(files, names);
  const roots = [...manifests.keys()].sort((a, b) => b.length - a.length);
  const own = byOwner(roots, names);
  const targetConsumer =
    options.onlyFile !== undefined
      ? roots.find(
          (r) => !r || options.onlyFile === r || options.onlyFile!.startsWith(r + "/"),
        )
      : undefined;
  const dtsSource: DtsSource = { rootDir: options.rootDir };
  // Installed declarations are read from disk and can change unseen.
  const kept = unaffected(
    files,
    roots,
    manifests,
    packs,
    wantDts ? undefined : options.prior,
  );
  for (const consumer of roots) {
    if (unchecked(files, consumer)) continue;
    if (targetConsumer !== undefined && consumer !== targetConsumer) continue;
    if (kept.has(consumer)) {
      const own = (x: { consumer: string }) => x.consumer === consumer;
      append(rawSql, options.prior!.rawSql.filter(own));
      append(composition, options.prior!.composition.filter(own));
      continue;
    }
    const paths = own.get(consumer)!;
    let remaining = options.budget ?? defaultBudget(files, paths);
    const tick = () => {
      if (--remaining < 0) throw new StopError("Analysis budget exceeded");
    };
    const lang = new Language(files, consumer, paths, tick, false);
    if (wantRaw && policy) {
      append(
        rawSql,
        scanConsumerRawSql(
          lang,
          consumer,
          paths,
          options.packsForConsumer ? options.packsForConsumer(consumer) : packs,
          policy,
          options.mapRecords,
        ),
      );
    }
    if (wantDts && policy) {
      const res = scanConsumerDtsContracts(lang, consumer, policy, dtsSource);
      append(dtsFindings, res.findings);
      Object.assign(excludedMethods, res.excludedMethods);
    }
    if (wantComp && policy) {
      append(composition, scanConsumerComposition(lang, consumer, policy).findings);
    }
  }
  return {
    ...(targetConsumer !== undefined ? { consumer: targetConsumer } : {}),
    rawSql,
    dts: { findings: dtsFindings, excludedMethods },
    composition,
  };
}

export function checkRawSql(
  files: Files,
  packs: readonly Pack[],
  policy: Policy | undefined,
  options: { packsForConsumer?: (consumer:string)=>readonly Pack[]; budget?: number; mapRecords?: readonly MapRecord[] } = {},
): RawSqlFinding[] {
  if (!policy?.rawSql || policy.rawSql.enforce === "off") return [];
  const names = Object.keys(files).sort();
  const manifests = consumers(files, names);
  const roots = [...manifests.keys()].sort((a, b) => b.length - a.length);
  const own = byOwner(roots, names);
  const findings: RawSqlFinding[] = [];
  for (const consumer of roots) {
    if (unchecked(files, consumer)) continue;
    const paths = own.get(consumer)!;
    let remaining = options.budget ?? defaultBudget(files, paths);
    const tick = () => {
      if (--remaining < 0) throw new StopError("Analysis budget exceeded");
    };
    const lang = new Language(files, consumer, paths, tick, false);
    append(
      findings,
      scanConsumerRawSql(
        lang,
        consumer,
        paths,
        options.packsForConsumer ? options.packsForConsumer(consumer) : packs,
        policy,
        options.mapRecords,
      ),
    );
  }
  return findings;
}

export function checkDtsContracts(
  files: Files,
  policy: Policy | undefined,
  options: {
    budget?: number;
    rootDir?: string;
    virtualFiles?: Record<string, string>;
  } = {},
): { findings: DtsFinding[]; excludedMethods: Record<string, string[]> } {
  const source: DtsSource = {
    rootDir: options.rootDir,
    virtualFiles: options.virtualFiles,
  };
  if (!source.rootDir && !source.virtualFiles) {
    return { findings: [], excludedMethods: {} };
  }
  const names = Object.keys(files).sort();
  const manifests = consumers(files, names);
  const roots = [...manifests.keys()].sort((a, b) => b.length - a.length);
  const own = byOwner(roots, names);
  const findings: DtsFinding[] = [];
  const excludedMethods: Record<string, string[]> = {};
  for (const consumer of roots) {
    if (unchecked(files, consumer)) continue;
    const paths = own.get(consumer)!;
    let remaining = options.budget ?? defaultBudget(files, paths);
    const tick = () => {
      if (--remaining < 0) throw new StopError("Analysis budget exceeded");
    };
    const lang = new Language(files, consumer, paths, tick, false);
    const res = scanConsumerDtsContracts(lang, consumer, policy, source);
    append(findings, res.findings);
    Object.assign(excludedMethods, res.excludedMethods);
  }
  return { findings, excludedMethods };
}

export function checkComposition(
  files: Files,
  policy: Policy | undefined,
  options: { budget?: number } = {},
): { findings: CompositionFinding[]; gaps: CompositionGap[] } {
  if (!policy?.composition || policy.composition.enforce === "off") {
    return { findings: [], gaps: [] };
  }
  const names = Object.keys(files).sort();
  const manifests = consumers(files, names);
  const roots = [...manifests.keys()].sort((a, b) => b.length - a.length);
  const own = byOwner(roots, names);
  const findings: CompositionFinding[] = [];
  const gaps: CompositionGap[] = [];
  for (const consumer of roots) {
    if (unchecked(files, consumer)) continue;
    const paths = own.get(consumer)!;
    let remaining = options.budget ?? defaultBudget(files, paths);
    const tick = () => {
      if (--remaining < 0) throw new StopError("Analysis budget exceeded");
    };
    const lang = new Language(files, consumer, paths, tick, false);
    const res = scanConsumerComposition(lang, consumer, policy);
    append(findings, res.findings);
    append(gaps, res.gaps);
  }
  return { findings, gaps };
}
