import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type {
  CompositionFinding,
  DtsFinding,
  RawSqlFinding,
} from "./engine";
import { loadPacks, packLocation, type Pack } from "./pack";
import {
  cacheRoot,
  checkPackUpdates,
  DEFAULT_REGISTRY,
  initProject,
  isPackUpdateDue,
  loadCachedPacks,
  loadLockedPacks,
  readManifestFiles,
  readPacksLock,
  readPackUpdateStatus,
  syncFromLock,
  syncPacks,
  writePackUpdateStatus,
} from "./registry";
import { append, hash, Report, Finding, sourceFile } from "./model";
import { compare, openPasses, reconcile } from "./reconcile";
import {
  mapFilesEqual,
  MapRecord,
  MapShardOptions,
  queryMap,
  readProjectMap,
  renderProjectMapFiles,
  summarizeMapRecords,
  writeProjectMap,
} from "./map-store";
import {
  parsePolicy,
  readPolicy,
  writePolicy,
} from "./policy";
import {
  appendPanelEvent,
  applyPanelMutation,
  buildAnalyzeSnapshot,
  buildShareGapReport,
  consumePanelGrant,
  readPanelState,
  writeLastAnalyze,
} from "./panel";
import {
  diffStandardFindings,
  draftPolicy,
  evaluateStandards,
  standardsBlindSpot,
  findReuseHints,
  type StandardFinding,
} from "./standards";
import { owner, routeRoot } from "./packages";
import {
  buildProjectReport,
  REPORT_FOLDER,
  REPORT_LIST,
  REPORT_PAGE,
  writeProjectReport,
} from "./project-report";
import {
  analyzedFile,
  compiledText,
  leftOut,
  omitted,
  config,
  countFiles,
  listFiles,
  listStagedFiles,
  overlay,
  readStagedFile,
  reviewed,
  workingCommit,
  snapshot,
  staged,
  state,
  target,
} from "./workspace";

const output = (x: unknown) =>
  process.stdout.write(JSON.stringify(x, null, 2) + "\n");
function stop(message: string): never {
  throw Error(message);
}
// The report after `init` runs in its own process: the project is initialized
// even if the analysis runs out of time or memory.
function reportAfterInit(root: string, timeout: number) {
  const run = spawnSync(
    process.execPath,
    ["--max-old-space-size=8192", __filename, "report"],
    { cwd: root, stdio: ["ignore", "pipe", "pipe"], timeout, encoding: "utf8" },
  );
  const again = " Run /code-assist:analyze to write the report.";
  if ((run.error as NodeJS.ErrnoException | undefined)?.code === "ETIMEDOUT")
    return {
      error: `The analysis took longer than ${timeout / 1000} seconds.${again}`,
    };
  try {
    if (run.status === 0)
      return JSON.parse(run.stdout) as {
        path?: string;
        error?: string;
      };
  } catch {}
  const own = /^code-assist: (.*)/m.exec(run.stderr ?? "")?.[1];
  return {
    error:
      (own ?? "The analysis stopped").replace(/\.$/, "") + "." + again,
  };
}
function summarize(report: Report) {
  const pct = (n: number, total: number) =>
    total ? Math.round((n * 1000) / total) / 10 : 0;
  const totals = {
    total: 0,
    pass: 0,
    unknown: 0,
    inapplicable: 0,
    violation: 0,
  };
  const scopes = new Map<
    string,
    { total: number; pass: number; unknown: number; inapplicable: number; violation: number }
  >();
  for (const e of report.evaluations) {
    totals.total++;
    totals[e.outcome]++;
    const row = scopes.get(e.scope) ?? {
      total: 0,
      pass: 0,
      unknown: 0,
      inapplicable: 0,
      violation: 0,
    };
    row.total++;
    row[e.outcome]++;
    scopes.set(e.scope, row);
  }
  const reasons = new Map<string, number>();
  for (const g of report.unknown) {
    const normalized = g.reason
      .replace(/Unresolved registration path .*/, "Unresolved registration path <...>")
      .replace(/Incomplete registration scope for .*/, "Incomplete registration scope for <root>")
      .replace(/declaration:[^\s]+/g, "declaration:<local>")
      .replace(/unavailable value [^\s]+/g, "unavailable value <id>")
      .replace(/at [^\s]+:\d+/g, "at <file>:<line>");
    const key =
      (g.pack ?? "-") +
      " | " +
      normalized +
      " | " +
      (g.rules ? g.rules.join(",") : "ALL");
    reasons.set(key, (reasons.get(key) ?? 0) + 1);
  }
  return {
    totals: {
      ...totals,
      passPercent: pct(totals.pass, totals.total),
      unknownPercent: pct(totals.unknown, totals.total),
      inapplicablePercent: pct(totals.inapplicable, totals.total),
    },
    bindings: report.bindings.map((b) => ({
      consumer: b.consumer,
      pack: b.pack,
      version: b.version,
      rules: b.rules.length,
      unverifiedRules: b.unverifiedRules.length,
    })),
    byScope: [...scopes.entries()].map(([scope, row]) => ({
      scope,
      ...row,
      passPercent: pct(row.pass, row.total),
      unknownPercent: pct(row.unknown, row.total),
    })),
    findings: report.findings.length,
    topUnknownReasons: [...reasons.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 20)
      .map(([key, count]) => ({ count, key })),
  };
}
// Dependency scopes are for comparison. Show the original diagnostic once
// even when a single broken file affects several packs or groups of rules.
function gapSummary(gaps: Report["unknown"]) {
  const messages = new Set<string>();
  for (const gap of gaps)
    if (gap.file && !gap.affectedFiles)
      messages.add(gap.file + ":" + (gap.line ?? 1) + " " + gap.reason);
  for (const gap of gaps)
    if (!gap.file && !gap.affectedFiles)
      messages.add((gap.consumer ? gap.consumer + " " : "") + gap.reason);
  return [...messages];
}
// The checks that a change switched off. `stopped`: a file, a package or its
// lock file can no longer be read. `packs`: the package had a release for a pack
// before and now nothing names it, or a new manifest took files away from it.
function switchedOff(
  before: Report,
  after: Report,
  files: Record<string, string>,
  packs: readonly Pack[],
  only?: string,
) {
  const id = (x: { consumer: string; pack?: string }) =>
    JSON.stringify([x.consumer, x.pack]);
  const lost = before.bindings.filter(
    (x) =>
      !x.otherMajor &&
      (only === undefined || x.consumer === only) &&
      !after.bindings.some((y) => id(y) === id(x)),
  );
  const ids = new Set(lost.map(id));
  const stops = (r: Report) => r.unknown.filter((x) => x.stopped);
  const known = new Set(gapSummary(stops(before)));
  const unbound = after.unknown.filter(
    (x) =>
      x.pack &&
      !x.rules &&
      !x.file &&
      ids.has(id(x)) &&
      !stops(after).some((y) => !y.file && y.consumer === x.consumer),
  );
  const roots = new Set(before.inputs?.map((x) => x.consumer));
  const taken = (after.inputs ?? []).flatMap(({ consumer }) => {
    if (roots.has(consumer) || (only !== undefined && consumer !== only)) return [];
    const texts = Object.keys(files)
      .filter((f) => sourceFile(f) && f.startsWith(consumer + "/"))
      .map((f) => files[f]);
    const names = before.bindings
      .filter(
        (x) =>
          !x.otherMajor &&
          (consumer + "/").startsWith(x.consumer && x.consumer + "/") &&
          !after.bindings.some((y) => y.consumer === consumer && y.pack === x.pack),
      )
      .flatMap((x) => {
        const pack = packs.find((p) => p.name === x.pack);
        const name = pack?.dependency;
        const used =
          pack?.files?.trees?.some((t) => routeRoot(x.consumer, consumer, t)) ||
          texts.some((t) => ['"', "'"].some((q) => t.includes(q + name + q) || t.includes(q + name + "/")));
        return name && used ? [name] : [];
      });
    return names.length
      ? [
          `${consumer}/package.json makes a package of its own that does not declare ${[...new Set(names)].join(", ")}`,
        ]
      : [];
  });
  return {
    stopped: gapSummary(stops(after)).filter((x) => !known.has(x)),
    packs: [...gapSummary(unbound), ...taken],
  };
}
function brief(
  d: ReturnType<typeof compare>,
  options: { showUnknown?: boolean; previousUnknown?: Report["unknown"] } = {},
) {
  const prevGaps = options.previousUnknown
    ? new Set(gapSummary(options.previousUnknown))
    : undefined;
  const unknownLines = options.showUnknown
    ? gapSummary(d.unknown).filter((line) => !prevGaps || !prevGaps.has(line))
    : [];
  return [
    ...(d.added.length > 4
      ? [String(d.added.length) + " new violations. Showing the first four."]
      : []),
    ...d.added
      .slice(0, 4)
      .map(
        (x) =>
          x.rule +
          " " +
          x.version +
          " " +
          x.file +
          ":" +
          x.line +
          " " +
          x.message +
          " " +
          x.related.map((r) => r.file + ":" + r.line).join(", ") +
          " " +
          x.source,
      ),
    ...d.advisory
      .slice(0, 3)
      .map(
        (x) =>
          "Advisory " +
          (x.unverified
            ? "target " +
              JSON.stringify(x.unverified.target) +
              " evidence " +
              JSON.stringify(x.unverified.evidence) +
              " "
            : "") +
          x.rule +
          " " +
          x.file +
          ":" +
          x.line +
          " " +
          x.message +
          " " +
          x.source,
      ),
    ...d.uncertain
      .slice(0, 3)
      .map((x) => "Unknown novelty " + x.rule + " " + x.file + ":" + x.line),
    ...unknownLines
      .slice(0, 3)
      .map((x) => "Incomplete " + x),
    ...[...new Set(d.reuse.map((x) => x.candidate.key))].slice(0, 3).map(
      (key) =>
        "Possible reuse for " +
        key +
        " — inspect " +
        d.reuse
          .filter((x) => x.candidate.key === key)
          .slice(0, 3)
          .map((x) => x.existing.key + " at " + x.existing.file + ":" + x.existing.line)
          .join(", ") +
        ". Use it when it does the same work.",
    ),
  ]
    .join("\n")
    .slice(0, 3500);
}
function main() {
  const mode = process.argv[2] ?? "check";
  const event = mode === "hook" ? JSON.parse(fs.readFileSync(0, "utf8")) : null;
  const root = path.resolve(
    event ? process.env.CLAUDE_PROJECT_DIR || event.cwd : process.cwd(),
  );
  const fail = (e: unknown) => {
    const message = (e instanceof Error ? e.message : "Invalid input").slice(
      0,
      1500,
    );
    process.stderr.write("code-assist: " + message + "\n");
    process.exitCode = 2;
  };
  const flag = (name: string) => {
    const i = process.argv.indexOf(name);
    return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : undefined;
  };
  if (mode === "query") {
    const customMap = flag("--map") ? path.resolve(root, flag("--map")!) : undefined;
    const consumerFilter = flag("--consumer");
    const loaded = readProjectMap(root, {
      filePath: customMap,
      ...(consumerFilter !== undefined ? { consumer: consumerFilter } : {}),
    });
    if (!loaded) {
      output({
        error:
          "Missing " +
          (customMap ? path.relative(root, customMap) : ".code-assist/map.jsonl") +
          ". Run analyze --update-map first.",
      });
      process.exitCode = 2;
      return;
    }
    const rawKind = flag("--kind");
    if (rawKind && !["file", "entity", "repository", "method"].includes(rawKind)) {
      stop("Expected --kind to be file, entity, repository, or method");
    }
    const rawLimit = flag("--limit");
    const limit = rawLimit !== undefined ? Number(rawLimit) : undefined;
    if (limit !== undefined && (!Number.isInteger(limit) || limit <= 0)) {
      stop("Expected --limit to be a positive integer");
    }
    const res = queryMap(loaded.map.records, {
      entity: flag("--entity"),
      container: flag("--container"),
      verb: flag("--verb"),
      consumer: consumerFilter,
      kind: rawKind as MapRecord["kind"] | undefined,
      file: flag("--file"),
      name: flag("--name"),
      limit,
    });
    output({
      meta: loaded.map.meta,
      mode: loaded.mode,
      count: res.results.length,
      total: res.total,
      results: res.results,
    });
    return;
  }
  if (mode === "policy") {
    const sub = process.argv[3] ?? "show";
    const currentPolicy = readPolicy(root);
    const draft = () => {
      try {
        return draftPolicy(readProjectMap(root)?.map.records);
      } catch {
        return draftPolicy();
      }
    };
    if (sub === "show") {
      output(currentPolicy ? { exists: true, policy: currentPolicy } : { exists: false });
      return;
    }
    if (sub === "init") {
      const dryRun = process.argv.includes("--dry-run");
      if (currentPolicy && !dryRun) {
        stop(".code-assist/policy.json already exists. Use add-noun, add-verb, add-alias, or edit it directly.");
      }
      const proposed = draft();
      if (!dryRun) writePolicy(root, proposed);
      output({ written: !dryRun, path: ".code-assist/policy.json", policy: proposed });
      return;
    }
    if (sub === "add-noun") {
      const word = process.argv[4]?.trim().toLowerCase();
      if (!word || !/^[a-z][a-z0-9-]*$/.test(word))
        stop("Expected a lowercase noun word, e.g. cli.cjs policy add-noun animal");
      const base = currentPolicy ?? draft();
      const nouns = [...new Set([...(base.vocabulary?.nouns ?? []), word])].sort();
      const next = parsePolicy({
        ...base,
        vocabulary: { ...(base.vocabulary ?? {}), nouns },
      });
      writePolicy(root, next);
      output({ added: word, nouns });
      return;
    }
    if (sub === "add-verb") {
      const word = process.argv[4]?.trim().toLowerCase();
      if (!word || !/^[a-z][a-z0-9]*$/.test(word))
        stop("Expected a lowercase verb word, e.g. cli.cjs policy add-verb approve");
      const base = currentPolicy ?? draft();
      const custom = [...new Set([...(base.verbs?.custom ?? []), word])].sort();
      const next = parsePolicy({
        ...base,
        verbs: { ...(base.verbs ?? {}), custom },
      });
      writePolicy(root, next);
      output({ added: word, custom });
      return;
    }
    if (sub === "add-alias") {
      const alias = process.argv[4]?.trim().toLowerCase();
      const canonical = process.argv[5]?.trim().toLowerCase();
      if (!alias || !canonical)
        stop("Expected alias and canonical noun, e.g. cli.cjs policy add-alias creature animal");
      const base = currentPolicy ?? draft();
      const aliases = { ...(base.vocabulary?.aliases ?? {}), [alias]: canonical };
      const next = parsePolicy({
        ...base,
        vocabulary: { ...(base.vocabulary ?? {}), aliases },
      });
      writePolicy(root, next);
      output({ added: { [alias]: canonical }, aliases });
      return;
    }
    stop("Expected policy show, init, add-noun, add-verb, or add-alias");
  }
  async function performPackUpdate(
    apply: boolean,
    opts?: { offline?: boolean; timeoutMs?: number },
  ): Promise<{ message: string; updated: boolean }> {
    const curCfg = config(root);
    const lock = readPacksLock(root);
    if (!lock) {
      return {
        message: "code-assist · project has no packs-lock.json yet. Run Initialize first.",
        updated: false,
      };
    }
    const { inspectReleases } =
      require("./engine.cjs") as typeof import("./engine");
    const consumers = inspectReleases(readManifestFiles(root));
    const publicKey = curCfg?.registry?.publicKey ?? DEFAULT_REGISTRY.publicKey;
    const status = await checkPackUpdates({
      root,
      consumers,
      publicKey,
      timeoutMs: opts?.timeoutMs ?? curCfg?.registry?.timeoutMs ?? 12000,
      offline: opts?.offline,
    });
    if (!status) {
      return {
        message: "code-assist · no locked packs to update.",
        updated: false,
      };
    }
    const changedNames = [...status.updatedPacks, ...status.newPacks];
    if (!status.hasUpdate) {
      return {
        message: `code-assist · packs up to date (${status.lockedRelease}).`,
        updated: false,
      };
    }
    if (!apply) {
      return {
        message: `code-assist · pack updates available (${changedNames.join(", ")} · ${status.latestRelease}).`,
        updated: false,
      };
    }
    const indexSha256 =
      status.latestRelease === DEFAULT_REGISTRY.release &&
      status.latestUrl === DEFAULT_REGISTRY.url
        ? DEFAULT_REGISTRY.indexSha256
        : undefined;
    const res = await initProject({
      root,
      consumers,
      baseUrl: status.latestUrl,
      release: status.latestRelease,
      indexSha256,
      publicKey,
      timeoutMs: opts?.timeoutMs ?? curCfg?.registry?.timeoutMs ?? 15000,
      offline: opts?.offline,
      autoSync: curCfg?.registry?.autoSync ?? true,
    });
    writePackUpdateStatus(root, {
      checkedAt: new Date().toISOString(),
      lockedRelease: res.release,
      latestRelease: res.release,
      latestUrl: status.latestUrl,
      updatedPacks: [],
      newPacks: [],
      hasUpdate: false,
    });
    return {
      message: `code-assist · updated ${changedNames.length} pack${changedNames.length === 1 ? "" : "s"} (${changedNames.join(", ")}) -> ${res.release}.`,
      updated: true,
    };
  }

  let panelAnalyzeMode = false;
  if (mode === "panel") {
    const sub = process.argv[3];
    if (sub === "state") {
      const dataDir = process.argv[4] || process.env.CLAUDE_PLUGIN_DATA || undefined;
      output(readPanelState(root, dataDir));
      return;
    }
    if (sub === "auto-update") {
      const curCfg = config(root);
      const hours = curCfg?.registry?.autoUpdateHours ?? 0;
      if (!curCfg?.enabled || hours <= 0 || !readPacksLock(root)) return;
      if (!isPackUpdateDue(readPackUpdateStatus(root), hours)) return;
      performPackUpdate(true, {
        timeoutMs: Math.min(curCfg.registry?.timeoutMs ?? 10000, 10000),
      })
        .then((r) => {
          if (r.updated) process.stdout.write(r.message + "\n");
        })
        .catch(() => {
          // Best-effort background schedule; never block or fail the session.
        });
      return;
    }
    if (sub === "run") {
      const dataDir = process.argv[4] ?? "";
      const action = process.argv[5] ?? "";
      const actionArgs = process.argv.slice(6);
      if (!action) {
        process.stdout.write("code-assist · missing panel action.\n");
        process.exitCode = 1;
        return;
      }
      if (!consumePanelGrant(dataDir, action)) {
        process.stdout.write(
          `code-assist · action "${action}" refused (must be triggered by a user click).\n`,
        );
        process.exitCode = 1;
        return;
      }
      if (action === "share-gap") {
        const [rule = "UNKNOWN", file = "", lineRaw = "", ...reasonParts] =
          actionArgs;
        const lineNum = Number(lineRaw);
        const report = buildShareGapReport(root, {
          rule,
          ...(file ? { file } : {}),
          ...(Number.isInteger(lineNum) && lineNum > 0 ? { line: lineNum } : {}),
          reason: reasonParts.join(" "),
        });
        process.stdout.write(report + "\n");
        return;
      }
      if (action === "check-updates" || action === "update-packs") {
        performPackUpdate(action === "update-packs", {
          offline: actionArgs.includes("--offline"),
        })
          .then((r) => {
            process.stdout.write(r.message + "\n");
          })
          .catch((err) => {
            process.stdout.write(
              `code-assist · pack update failed: ${err instanceof Error ? err.message : String(err)}\n`,
            );
            process.exitCode = 1;
          });
        return;
      }
      if (action === "init") {
        const curCfg = config(root);
        const reg: {
          url: string;
          release: string;
          indexSha256?: string;
          publicKey?: string;
        } = curCfg?.registry ?? DEFAULT_REGISTRY;
        const { inspectReleases } =
          require("./engine.cjs") as typeof import("./engine");
        const manifestFiles = readManifestFiles(root);
        const consumerInfo = inspectReleases(manifestFiles);
        initProject({
          root,
          consumers: consumerInfo,
          baseUrl: reg.url,
          release: reg.release,
          indexSha256: reg.indexSha256,
          publicKey: reg.publicKey,
          timeoutMs: curCfg?.registry?.timeoutMs,
          offline: actionArgs.includes("--offline"),
          autoSync: true,
        })
          .then((res) => {
            const count = res.packs.length;
            const report = reportAfterInit(root, 240_000);
            process.stdout.write(
              `code-assist · initialized (${count} pack${count === 1 ? "" : "s"} locked, ${res.release}) · ${report.path ? "report: " + report.path : "no report: " + report.error}\n`,
            );
            if (res.missing.length) process.exitCode = 3;
          })
          .catch((err) => {
            process.stdout.write(
              `code-assist · init failed: ${err instanceof Error ? err.message : String(err)}\n`,
            );
            process.exitCode = 1;
          });
        return;
      }
      if (action === "analyze") {
        panelAnalyzeMode = true;
      } else {
        try {
          const msg = applyPanelMutation(root, action, actionArgs);
          process.stdout.write(msg + "\n");
        } catch (err) {
          process.stdout.write(
            `code-assist · ${err instanceof Error ? err.message : String(err)}\n`,
          );
          process.exitCode = 1;
        }
        return;
      }
    } else {
      stop("Expected panel state or panel run");
    }
  }
  const cfg = config(root);
  if (mode === "init") {
    const cliUrl = flag("--url");
    const cliRelease = flag("--release");
    const cliSha = flag("--sha256");
    const cliPubRaw = flag("--public-key");
    const cliPublicKey = cliPubRaw
      ? cliPubRaw.includes("-----BEGIN ")
        ? cliPubRaw
        : fs.readFileSync(path.resolve(root, cliPubRaw), "utf8")
      : undefined;
    const hasCustomCli =
      cliUrl !== undefined ||
      cliRelease !== undefined ||
      cliSha !== undefined ||
      cliPublicKey !== undefined;
    let reg: {
      url: string;
      release: string;
      indexSha256?: string;
      publicKey?: string;
    };
    if (hasCustomCli) {
      if (cliPublicKey && cliRelease) {
        reg = {
          url:
            cliUrl ??
            `https://raw.githubusercontent.com/girayk/code-assist-packs/${cliRelease}`,
          release: cliRelease,
          ...(cliSha ? { indexSha256: cliSha } : {}),
          publicKey: cliPublicKey,
        };
      } else if (cliUrl && cliRelease && cliSha) {
        reg = {
          url: cliUrl,
          release: cliRelease,
          indexSha256: cliSha,
        };
      } else {
        stop(
          "Provide --url, --release, and --sha256 together, or --release and --public-key (with optional --url)",
        );
      }
    } else {
      reg = cfg?.registry ?? DEFAULT_REGISTRY;
    }
    const { inspectReleases } =
      require("./engine.cjs") as typeof import("./engine");
    const manifestFiles = readManifestFiles(root);
    const consumerInfo = inspectReleases(manifestFiles);
    initProject({
      root,
      consumers: consumerInfo,
      baseUrl: reg.url,
      release: reg.release,
      indexSha256: reg.indexSha256,
      publicKey: reg.publicKey,
      timeoutMs: cfg?.registry?.timeoutMs,
      offline: process.argv.includes("--offline"),
      autoSync: process.argv.includes("--auto-sync"),
      preferLatest:
        !hasCustomCli &&
        (!cfg?.registry ||
          (cfg.registry.url === DEFAULT_REGISTRY.url &&
            cfg.registry.release === DEFAULT_REGISTRY.release)),
    })
      .then((res) => {
        output(
          process.argv.includes("--no-report")
            ? res
            : { ...res, report: reportAfterInit(root, 480_000) },
        );
        if (res.missing.length) process.exitCode = 3;
      })
      .catch(fail);
    return;
  }
  if (!cfg && !panelAnalyzeMode) {
    if (!event) output({ enabled: false });
    return;
  }
  const activeRunCfg: NonNullable<ReturnType<typeof config>> = cfg ?? {
    enabled: true,
    required: [],
    exclude: [],
    documentation: true,
    autoUpdateMap: false,
    confirmShell: false,
    showUnknown: false,
  };
  let existingLock = readPacksLock(root);
  if (mode === "sync") {
    const offline = process.argv.includes("--offline");
    const task = existingLock
      ? syncFromLock({
          lock: existingLock,
          timeoutMs: activeRunCfg.registry?.timeoutMs,
          offline,
        })
      : (() => {
          const targetRegistry: {
            url: string;
            release: string;
            indexSha256?: string;
            publicKey?: string;
            timeoutMs?: number;
          } = activeRunCfg.registry ?? {
            ...DEFAULT_REGISTRY,
            timeoutMs: undefined,
          };
          return syncPacks({
            root,
            baseUrl: targetRegistry.url,
            release: targetRegistry.release,
            indexSha256: targetRegistry.indexSha256,
            publicKey: targetRegistry.publicKey,
            timeoutMs: targetRegistry.timeoutMs,
            offline,
          });
        })();
    task
      .then((res) => {
        output(res);
        if (res.missing.length) process.exitCode = 3;
      })
      .catch(fail);
    return;
  }
  if (
    mode === "hook" &&
    event?.hook_event_name === "SessionStart" &&
    (activeRunCfg.registry?.autoSync ||
      (existingLock &&
        (activeRunCfg.registry?.autoUpdateHours ?? 0) > 0 &&
        isPackUpdateDue(
          readPackUpdateStatus(root),
          activeRunCfg.registry?.autoUpdateHours ?? 0,
        )))
  ) {
    const runSessionSync = async (): Promise<string | undefined> => {
      const notes: string[] = [];
      const hours = activeRunCfg.registry?.autoUpdateHours ?? 0;
      if (
        existingLock &&
        hours > 0 &&
        isPackUpdateDue(readPackUpdateStatus(root), hours)
      ) {
        try {
          const upd = await performPackUpdate(true, {
            timeoutMs: Math.min(activeRunCfg.registry?.timeoutMs ?? 8000, 8000),
          });
          if (upd.updated) {
            existingLock = readPacksLock(root);
            notes.push(upd.message.replace(/^code-assist · /, ""));
          }
        } catch (e) {
          notes.push(
            "Pack update check skipped: " +
              (e instanceof Error ? e.message : "offline") +
              ".",
          );
        }
      }
      if (activeRunCfg.registry?.autoSync) {
        const res = existingLock
          ? await syncFromLock({
              lock: existingLock,
              timeoutMs: activeRunCfg.registry.timeoutMs,
            })
          : await syncPacks({
              root,
              baseUrl: activeRunCfg.registry.url,
              release: activeRunCfg.registry.release,
              indexSha256: activeRunCfg.registry.indexSha256,
              publicKey: activeRunCfg.registry.publicKey,
              timeoutMs: activeRunCfg.registry.timeoutMs,
            });
        if (res.downloaded.length) {
          notes.push("Synced packs: " + res.downloaded.join(", ") + ".");
        }
      }
      return notes.length ? notes.join(" ") : undefined;
    };
    runSessionSync()
      .then((note) => execute(note))
      .catch((e) => {
        const msg = e instanceof Error ? e.message : "sync failed";
        try {
          execute("Pack sync warning: " + msg + ".");
        } catch (inner) {
          fail(inner);
        }
      });
    return;
  }
  execute();
  function execute(syncNote?: string) {
  const activeCfg = activeRunCfg;
  const bundledPacksDir = path.join(__dirname, "../packs");
  const cached = existingLock
    ? loadLockedPacks(existingLock)
    : activeCfg.registry
      ? loadCachedPacks(
          path.join(cacheRoot(), activeCfg.registry.release),
          activeCfg.registry.indexSha256,
          activeCfg.registry.publicKey,
        )
      : !fs.existsSync(bundledPacksDir)
        ? loadCachedPacks(
            path.join(cacheRoot(), DEFAULT_REGISTRY.release),
            DEFAULT_REGISTRY.indexSha256,
            DEFAULT_REGISTRY.publicKey,
          )
        : undefined;
  const packs = cached ? cached.packs : loadPacks(bundledPacksDir);
  const guidesDir = cached ? cached.guidesDir : __dirname;
  const integrity: Record<string, { pack: string; doc: string; path?: string }> =
    cached
      ? Object.fromEntries(
          packs.map((p) => [
            p.name,
            {
              pack: hash(JSON.stringify(p)),
              doc: cached.guideHashes[p.name] ?? "",
              path: packLocation(p),
            },
          ]),
        )
      : JSON.parse(
          fs.readFileSync(path.join(__dirname, "integrity.json"), "utf8"),
        );
  if (
    !cached &&
    (packs.length !== Object.keys(integrity).length ||
      packs.some(
        (p) =>
          integrity[p.name]?.pack !== hash(JSON.stringify(p)) ||
          integrity[p.name]?.path !== packLocation(p),
      ))
  )
    stop("Missing or modified distribution pack. Rebuild the plugin.");
  // The engine holds the compiler, so only a call that needs it loads it.
  type Engine = typeof import("./engine");
  const engine = () => require("./engine.cjs") as Engine;
  const analyze: Engine["analyze"] = (...args) =>
    engine().analyze(...args);
  const buildProjectMap: Engine["buildProjectMap"] = (...args) =>
    engine().buildProjectMap(...args);
  const checkComposition: Engine["checkComposition"] = (...args) =>
    engine().checkComposition(...args);
  const checkDtsContracts: Engine["checkDtsContracts"] = (...args) =>
    engine().checkDtsContracts(...args);
  const checkedFiles: Engine["checkedFiles"] = (...args) =>
    engine().checkedFiles(...args);
  const checkRawSql: Engine["checkRawSql"] = (...args) =>
    engine().checkRawSql(...args);
  const diffCompositionFindings: Engine["diffCompositionFindings"] = (...args) =>
    engine().diffCompositionFindings(...args);
  const diffDtsFindings: Engine["diffDtsFindings"] = (...args) =>
    engine().diffDtsFindings(...args);
  const diffRawSqlFindings: Engine["diffRawSqlFindings"] = (...args) =>
    engine().diffRawSqlFindings(...args);
  const rawSqlBlindSpot: Engine["rawSqlBlindSpot"] = (...args) =>
    engine().rawSqlBlindSpot(...args);
  const scanPolicy: Engine["scanPolicy"] = (...args) =>
    engine().scanPolicy(...args);
  const updateProjectMapIncremental: Engine["updateProjectMapIncremental"] = (...args) =>
    engine().updateProjectMapIncremental(...args);
  const packRelease =
    existingLock?.release ?? activeCfg.registry?.release ?? DEFAULT_REGISTRY.release;
  const policy = readPolicy(root);
  const safeReadMap = () => {
    try {
      return readProjectMap(root);
    } catch {
      return undefined;
    }
  };
  const resolveShardOptions = (
    existingMode?: "single" | "sharded",
  ): MapShardOptions => {
    if (process.argv.includes("--sharded")) return { sharded: true };
    if (process.argv.includes("--single")) return { sharded: false };
    if (policy?.map?.sharded !== undefined) {
      return {
        sharded: policy.map.sharded,
        shardThreshold: policy.map.shardThreshold,
      };
    }
    if (existingMode === "sharded") return { sharded: true };
    return { shardThreshold: policy?.map?.shardThreshold };
  };
  const hasRawSqlPolicy = Boolean(policy?.rawSql && policy.rawSql.enforce !== "off");
  const hasDtsPolicy = Boolean(
    policy?.standards?.dtsContracts && policy.standards.dtsContracts !== "off",
  );
  const hasStandardRules = Boolean(
    policy?.standards &&
      (policy.standards.ownerReturn !== "off" ||
        policy.standards.vocabulary !== "off" ||
        policy.standards.naming !== "off"),
  );
  const hasStandardsPolicy = Boolean(
    hasStandardRules ||
      (policy?.standards && policy.standards.reuseHint !== "off"),
  );
  const hasCompositionPolicy = Boolean(
    policy?.composition && policy.composition.enforce !== "off",
  );
  const hasActivePolicy =
    hasRawSqlPolicy || hasStandardsPolicy || hasDtsPolicy || hasCompositionPolicy;
  type PolicySnap = {
    consumer?: string;
    rawSql: RawSqlFinding[];
    standards: StandardFinding[];
    dts: DtsFinding[];
    composition: CompositionFinding[];
    map?: ReturnType<typeof buildProjectMap>;
  };
  type PolicyPrior = NonNullable<
    NonNullable<Parameters<typeof scanPolicy>[3]>["prior"]
  >;
  function policySnapshot(
    files: Record<string, string>,
    mapSeed?: ReturnType<typeof buildProjectMap>,
    includeSuggestions = false,
    onlyFile?: string,
    prior?: PolicyPrior,
  ): PolicySnap {
    files = readable(files);
    const map = hasStandardsPolicy
      ? updateProjectMapIncremental(files, mapSeed, {
          packRelease,
          budget: activeCfg.budget,
          packs,
          mapConfig: policy?.map,
        }).map
      : undefined;
    const scanned = scanPolicy(files, packs, policy, {
      budget: activeCfg.budget,
      rootDir: root,
      mapRecords: includeSuggestions
        ? (map?.records ?? mapSeed?.records)
        : undefined,
      includeRawSql: hasRawSqlPolicy,
      includeDts: hasDtsPolicy || hasStandardRules,
      includeComposition: hasCompositionPolicy,
      ...(onlyFile !== undefined ? { onlyFile } : {}),
      prior,
    });
    const stdRecords =
      hasStandardRules && map
        ? scanned.consumer !== undefined
          ? map.records.filter((r) => r.consumer === scanned.consumer)
          : map.records
        : [];
    const standards =
      hasStandardRules && map
        ? evaluateStandards(stdRecords, policy, scanned.dts.excludedMethods)
        : [];
    return {
      ...(scanned.consumer !== undefined ? { consumer: scanned.consumer } : {}),
      rawSql: scanned.rawSql,
      standards,
      dts: scanned.dts.findings,
      composition: scanned.composition,
      map,
    };
  }
  function diffPolicy(
    before: {
      rawSql: RawSqlFinding[];
      standards: StandardFinding[];
      dts?: DtsFinding[];
      composition?: CompositionFinding[];
      map?: ReturnType<typeof buildProjectMap>;
    },
    after: PolicySnap,
  ) {
    const added: (
      | RawSqlFinding
      | StandardFinding
      | DtsFinding
      | CompositionFinding
    )[] = [
      ...diffRawSqlFindings(before.rawSql, after.rawSql),
      ...diffStandardFindings(before.standards, after.standards),
      ...diffDtsFindings(before.dts ?? [], after.dts),
      ...diffCompositionFindings(before.composition ?? [], after.composition),
    ];
    if (before.map && after.map) {
      append(added, findReuseHints(before.map.records, after.map.records, policy));
    }
    return added;
  }
  function formatPolicyFindings(
    items: readonly { rule: string; file: string; line: number; message: string }[],
  ) {
    return items
      .slice(0, 4)
      .map((f) => `${f.rule} ${f.file}:${f.line} ${f.message}`)
      .join("\n")
      .slice(0, 3500);
  }
  function refreshMap(files: Record<string, string>): string | undefined {
    const prior = safeReadMap();
    if (!prior) return undefined;
    files = readable(files);
    const { map, changed, updatedConsumers } = updateProjectMapIncremental(
      files,
      prior.map,
      { packRelease, budget: activeCfg.budget, packs, mapConfig: policy?.map },
    );
    const shardOpts = resolveShardOptions(prior.mode);
    const rendered = renderProjectMapFiles(map.meta, map.records, shardOpts);
    if (!changed && mapFilesEqual(prior.files, rendered.files)) return undefined;
    try {
      const res = writeProjectMap(root, map.meta, map.records, shardOpts);
      const target =
        res.mode === "sharded"
          ? ".code-assist/map/ (" + res.writtenFiles.length + " shard" + (res.writtenFiles.length === 1 ? "" : "s") + ")"
          : ".code-assist/map.jsonl";
      return (
        "Updated " +
        target +
        (updatedConsumers.length
          ? " (" + updatedConsumers.map((c) => c || "root").join(", ") + ")"
          : "") +
        "."
      );
    } catch (e) {
      return "Map refresh skipped: " + (e instanceof Error ? e.message : "busy");
    }
  }
  const extra = packs.flatMap((p) => p.files?.pathExtensions ?? []);
  const documents = [
    ...new Set([
      ...packs.flatMap((p) =>
        p.manifest?.document ? [p.manifest.document.file] : [],
      ),
      ...(packs.some((p) => p.ignoredChecks?.length) ? [".gitignore"] : []),
      ...packs.flatMap((p) =>
        (p.generated ?? []).flatMap((g) => g.output?.document ?? []),
      ),
      ...packs.flatMap((p) =>
        (p.declarations ?? []).flatMap((d) => {
          const candidates =
            d.kind === "listed" ? [d.registryFile] : d.declaredIn;
          return candidates
            .filter((g) => !g.includes("*") && !g.includes("?"))
            .map((g) => path.posix.basename(g));
        }),
      ),
    ]),
  ];
  const unread = [...new Set(packs.flatMap((p) => p.unreadExtensions ?? []))];
  // What the result does not cover. A clean result must not look complete.
  const limits = (files: Record<string, string>) => {
    const count = countFiles(root, unread);
    const left = omitted(files);
    const names = (list: string[], text: string) =>
      list.length
        ? list.length +
          text +
          ": " +
          list.slice(0, 5).join(", ") +
          (list.length > 5 ? ", ..." : "")
        : [];
    return [
      left.packages.length
        ? "Too much source for one run. Not checked: " +
          left.packages
            .slice(0, 5)
            .map((p) => p.name + " (" + p.size + " MB)")
            .join(", ") +
          (left.packages.length > 5
            ? " and " + (left.packages.length - 5) + " more"
            : "") +
          ". To check one of them, exclude others with `exclude` in .code-assist/config.json."
        : [],
      names(left.large, " file(s) over 16 MB are not checked"),
      names(left.excluded, " file(s) are excluded in the settings"),
      names(left.compiled, " bundled or binary file(s) are not checked"),
      rawSqlBlindSpot(files, packs, policy) ?? [],
      standardsBlindSpot(packs, policy),
      count
        ? count +
          " file(s) with the extension " +
          unread.map((ext) => "." + ext).join(", ") +
          " are not checked. Only JavaScript and TypeScript files are."
        : [],
    ].flat();
  };
  const withoutPack = (report: Report, files: Record<string, string>) => {
    const bound = new Set(report.bindings.map((x) => x.pack));
    const known = new Set([
      // The pack of a framework also describes the packages next to it.
      ...packs
        .filter((p) => bound.has(p.name))
        .flatMap((p) => [
          ...Object.keys(p.requires),
          ...(p.selectors ?? []).map((s) => s.from),
        ]),
      ...Object.keys(files)
        .filter((file) => path.posix.basename(file) === "package.json")
        .map((file) => /"name"\s*:\s*"([^"]+)"/.exec(files[file])?.[1]),
    ]);
    return [
      ...new Set(report.unsupported.map((row) => row.slice(row.indexOf(" ") + 1))),
    ].filter((name) => !known.has(name) && !name.startsWith("@types/"));
  };
  const unchecked = (report: Report, files: Record<string, string>) => {
    const names = withoutPack(report, files);
    const other = [
      ...new Set(
        report.bindings
          .filter((b) => b.otherMajor)
          .map((b) => {
            const pack = packs.find((p) => p.name === b.pack)!;
            return (
              pack.dependency + " " + b.version + " (reviewed: " + pack.version + ")"
            );
          }),
      ),
    ];
    const majors = other.length
      ? [
          "Not checked, because the installed major version was not reviewed: " +
            other.slice(0, 20).join(", ") +
            (other.length > 20 ? ", ..." : ""),
        ]
      : [];
    return names.length
      ? [
          ...majors,
          (names.length === 1
            ? "1 dependency has no pack and is not checked: "
            : names.length + " dependencies have no pack and are not checked: ") +
            names.slice(0, 20).join(", ") +
            (names.length > 20 ? ", ..." : ""),
        ]
      : majors;
  };
  const limited = { exclude: activeCfg.exclude };
  const view = (file?: string) =>
    snapshot(root, file, extra, documents, limited);
  const digest = (value: unknown) => hash(JSON.stringify(value));
  // The last analyzed view of this process or session. Only packages that an
  // edit can affect are analyzed again.
  type Analysis = { files: Record<string, string>; report: Report };
  let latest: Analysis | undefined;
  const reports = new WeakMap<Record<string, string>, Report>();
  const digests = (files: Record<string, string>) =>
    Object.fromEntries(
      Object.entries(files).map(([file, text]) => [file, hash(text)]),
    );
  const changes = (
    from: Pick<Analysis, "files">,
    to: Record<string, string>,
  ) =>
    [...new Set([...Object.keys(from.files), ...Object.keys(to)])].filter(
      (file) => from.files[file] !== to[file],
    );
  const run = (files: Record<string, string>) => {
    const next = digests(files);
    const changed = latest && changes(latest, next);
    const report =
      changed && !changed.length
        ? latest!.report
        : analyze(
            files,
            packs,
            { ...activeCfg, dtsRoot: root, partial: true },
            changed && { report: latest!.report, changed },
          );
    latest = { files: next, report };
    reports.set(files, report);
    return report;
  };
  // The view for the policy checks and the map.
  const readable = (files: Record<string, string>) => {
    const last = latest;
    const report = reports.get(files) ?? run(files);
    latest = last;
    return checkedFiles(files, report);
  };
  const checkSettings = () => {
    if (digest(cfg ?? null) !== digest(config(root) ?? null))
      stop("Project settings changed during analysis");
  };
  function verify(files: Record<string, string>, file?: string) {
    if (digest(files) !== digest(view(file)))
      stop("Stale project view. Retry against the current source.");
    checkSettings();
  }
  function current(files = view()) {
    const report = run(files);
    verify(files);
    return report;
  }
  const saveReport = (
    files: Record<string, string>,
    report: Report,
    policyFindings: Parameters<typeof buildProjectReport>[0]["policyFindings"],
  ) => {
    let version: string | undefined;
    try {
      version = JSON.parse(
        fs.readFileSync(
          path.join(__dirname, "../.claude-plugin/plugin.json"),
          "utf8",
        ),
      ).version;
    } catch {}
    let name: unknown;
    try {
      name = JSON.parse(files["package.json"]).name;
    } catch {}
    const { page, list, summary } = buildProjectReport({
      report,
      packs,
      project: typeof name === "string" && name ? name : path.basename(root),
      version,
      packRelease,
      revision: workingCommit(root),
      date: new Date(),
      sources: Object.keys(files).filter((f) => sourceFile(f)).length,
      policyFindings,
      left: omitted(files),
      unread: listFiles(root, unread),
      unsupported: withoutPack(report, files),
      notes: [
        rawSqlBlindSpot(files, packs, policy) ?? [],
        standardsBlindSpot(packs, policy),
      ].flat(),
    });
    writeProjectReport(root, page, list);
    return {
      path: REPORT_FOLDER + "/" + REPORT_PAGE,
      list: REPORT_FOLDER + "/" + REPORT_LIST,
      ...summary,
    };
  };
  if (mode === "staged") {
    const a = staged(root, false, extra, documents, limited),
      b = staged(root, true, extra, documents, limited);
    const diff = compare(run(a), run(b));
    if (
      hash(JSON.stringify(b)) !==
      hash(JSON.stringify(staged(root, true, extra, documents, limited)))
    )
      stop("Index changed during analysis");
    if (digest(a) !== digest(staged(root, false, extra, documents, limited)))
      stop("HEAD changed during analysis");
    checkSettings();
    const cachedMap = hasActivePolicy ? safeReadMap()?.map : undefined;
    const beforePol = hasActivePolicy ? policySnapshot(a, cachedMap, false) : undefined;
    const afterPol = hasActivePolicy
      ? policySnapshot(b, beforePol?.map ?? cachedMap, true)
      : undefined;
    const addedPolicy =
      beforePol && afterPol ? diffPolicy(beforePol, afterPol) : [];
    let mapCheck: { ok: boolean; reason?: string } | undefined;
    if (process.argv.includes("--check-map")) {
      const stagedSingle = listStagedFiles(root, ".code-assist/map.jsonl");
      const stagedShards = listStagedFiles(root, ".code-assist/map").filter((p) =>
        p.endsWith(".jsonl"),
      );
      const stagedPaths = [...new Set([...stagedSingle, ...stagedShards])].sort();
      if (!stagedPaths.length) {
        mapCheck = {
          ok: false,
          reason: "Missing staged .code-assist/map.jsonl (or .code-assist/map/*.jsonl). Run analyze --update-map and stage it.",
        };
      } else {
        const expected =
          afterPol?.map ??
          buildProjectMap(readable(b), {
            packRelease,
            budget: activeCfg.budget,
            packs,
            mapConfig: policy?.map,
          });
        const existingMode =
          stagedShards.length > 0 && stagedSingle.length === 0
            ? "sharded"
            : "single";
        const expectedRendered = renderProjectMapFiles(
          expected.meta,
          expected.records,
          resolveShardOptions(existingMode),
        );
        const stagedContents: Record<string, string> = {};
        for (const rel of stagedPaths) {
          const content = readStagedFile(root, rel);
          if (content !== undefined) stagedContents[rel] = content;
        }
        mapCheck = mapFilesEqual(stagedContents, expectedRendered.files)
          ? { ok: true }
          : {
              ok: false,
              reason:
                expectedRendered.mode === "sharded"
                  ? "Staged .code-assist/map/*.jsonl shards are out of date. Run analyze --update-map and stage them."
                  : "Staged .code-assist/map.jsonl is out of date. Run analyze --update-map and stage it.",
            };
      }
    }
    output({
      ...diff,
      ...(addedPolicy.length ? { policyFindings: addedPolicy } : {}),
      ...(mapCheck ? { mapCheck } : {}),
    });
    if (
      diff.added.length ||
      (mapCheck && !mapCheck.ok) ||
      addedPolicy.some((f) => f.enforce === "deny")
    )
      process.exitCode = 1;
    return;
  }
  if (!event) {
    if (mode === "analyze" || panelAnalyzeMode) {
      const files = view();
      const result = current(files);
      const checked = readable(files);
      const projectMap = buildProjectMap(checked, {
        packRelease,
        budget: activeCfg.budget,
        packs,
        mapConfig: policy?.map,
      });
      const prior = safeReadMap();
      const shardOpts = resolveShardOptions(prior?.mode);
      const rendered = renderProjectMapFiles(
        projectMap.meta,
        projectMap.records,
        shardOpts,
      );
      const changed = !mapFilesEqual(prior?.files, rendered.files);
      const updateMap = panelAnalyzeMode || process.argv.includes("--update-map");
      let written = false;
      if (updateMap && changed) {
        writeProjectMap(root, projectMap.meta, projectMap.records, shardOpts);
        written = true;
      }
      const dtsRes =
        hasDtsPolicy || hasStandardsPolicy
          ? checkDtsContracts(checked, policy, {
              budget: activeCfg.budget,
              rootDir: root,
            })
          : { findings: [], excludedMethods: {} };
      const compRes = hasCompositionPolicy
        ? checkComposition(checked, policy, { budget: activeCfg.budget })
        : { findings: [], gaps: [] };
      const policyFindings = [
        ...checkRawSql(checked, packs, policy, {
          budget: activeCfg.budget,
          mapRecords: projectMap.records,
        }),
        ...evaluateStandards(
          projectMap.records,
          policy,
          dtsRes.excludedMethods,
        ),
        ...dtsRes.findings,
        ...compRes.findings,
      ];
      const mapRecordSummary = summarizeMapRecords(projectMap.records);
      const snap = buildAnalyzeSnapshot({
        findings: result.findings,
        policyFindings,
        unknown: [
          ...result.unknown,
          ...compRes.gaps.map((g) => ({
            rules: [g.rule],
            file: g.file,
            line: g.line,
            reason: g.reason,
          })),
        ],
        map: {
          mode: rendered.mode,
          files: Object.keys(rendered.files).length,
          records: mapRecordSummary.total,
        },
      });
      writeLastAnalyze(root, snap);
      let saved: { path?: string; error?: string };
      try {
        saved = saveReport(files, result, policyFindings);
      } catch (e) {
        saved = { error: e instanceof Error ? e.message : "not written" };
      }
      const notes = [...limits(files), ...unchecked(result, files)];
      if (panelAnalyzeMode) {
        process.stdout.write(
          `code-assist · analyze: ${snap.totals.blocking} blocking, ${snap.totals.policy} policy, ${snap.totals.unknown} unknown${written ? " · map updated" : ""}${saved.path ? " · report: " + saved.path : ""}.\n` +
            notes.map((note) => note + "\n").join(""),
        );
        return;
      }
      output({
        summary: summarize(result),
        ...(notes.length ? { notes } : {}),
        report: saved,
        findings: result.findings,
        unknown: result.unknown,
        ...(policyFindings.length ? { policyFindings } : {}),
        map: {
          path:
            rendered.mode === "sharded"
              ? ".code-assist/map/"
              : ".code-assist/map.jsonl",
          mode: rendered.mode,
          files: Object.keys(rendered.files).sort(),
          packRelease,
          changed,
          written,
          records: mapRecordSummary,
        },
      });
      const denied =
        result.findings.some((f) => !f.advisory) ||
        policyFindings.some((f) => f.enforce === "deny");
      process.exitCode = denied ? 1 : result.unknown.length ? 3 : 0;
      return;
    }
    if (!["check", "map", "sync", "report"].includes(mode))
      stop("Expected init, analyze, report, query, policy, check, staged, map, sync or hook");
    const files = view();
    const result = current(files);
    const checked = readable(files);
    const hasStandards = Boolean(
      policy?.standards &&
        (policy.standards.ownerReturn !== "off" ||
          policy.standards.vocabulary !== "off" ||
          policy.standards.naming !== "off"),
    );
    const policyChecked = mode === "check" || mode === "report";
    const checkMapRecords =
      policyChecked
        ? hasStandards
          ? updateProjectMapIncremental(checked, safeReadMap()?.map, {
              packRelease,
              budget: activeCfg.budget,
              packs,
              mapConfig: policy?.map,
            }).map.records
          : safeReadMap()?.map.records
        : undefined;
    const checkDts =
      policyChecked && (hasDtsPolicy || hasStandards)
        ? checkDtsContracts(checked, policy, {
            budget: activeCfg.budget,
            rootDir: root,
          })
        : { findings: [], excludedMethods: {} };
    const checkComp =
      policyChecked && hasCompositionPolicy
        ? checkComposition(checked, policy, { budget: activeCfg.budget })
        : { findings: [], gaps: [] };
    const policyFindings =
      policyChecked
        ? [
            ...checkRawSql(checked, packs, policy, {
              budget: activeCfg.budget,
              mapRecords: checkMapRecords,
            }),
            ...evaluateStandards(
              checkMapRecords ?? [],
              policy,
              checkDts.excludedMethods,
            ),
            ...checkDts.findings,
            ...checkComp.findings,
          ]
        : [];
    if (mode === "report") {
      output(saveReport(files, result, policyFindings));
      return;
    }
    const summary = mode === "check" && process.argv.includes("--summary");
    const notes = mode === "map" ? [] : [...limits(files), ...unchecked(result, files)];
    output(
      mode === "map"
        ? result.map
        : summary
          ? {
              ...summarize(result),
              ...(notes.length ? { notes } : {}),
              ...(policyFindings.length
                ? { policyFindings: policyFindings.length }
                : {}),
            }
          : {
              ...result,
              inputs: undefined,
              methods: undefined,
              kept: undefined,
              ...(policyFindings.length ? { policyFindings } : {}),
              ...(notes.length ? { notes } : {}),
            },
    );
    if (mode === "check") {
      const denied =
        result.findings.some((f) => !f.advisory) ||
        policyFindings.some((f) => f.enforce === "deny");
      process.exitCode = denied ? 1 : result.unknown.length ? 3 : 0;
    }
    return;
  }
  const hook = event.hook_event_name,
    tool = event.tool_name;
  const store = state(root, event.session_id);
  const context = (message: string) => {
    if (message)
      output({
        hookSpecificOutput: { hookEventName: hook, additionalContext: message },
      });
  };
  const deny = (reason: string, permissionDecision = "deny") =>
    output({
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision,
        permissionDecisionReason: reason,
      },
    });
  const doc = (id: string) => path.join(guidesDir, id + ".md");
  if (hook === "PostToolUse" && tool === "Read") {
    const f = event.tool_response?.file;
    for (const p of packs) {
      if (
        event.tool_input?.file_path !== doc(p.name) ||
        typeof f?.content !== "string"
      )
        continue;
      const expected = integrity[p.name].doc;
      if (hash(f.content) === expected || hash(f.content + "\n") === expected) {
        store.set("read-" + p.name, expected);
        appendPanelEvent(process.env.CLAUDE_PLUGIN_DATA, root, {
          type: "guide-read",
          pack: p.name,
        });
      }
    }
    return;
  }
  if (hook === "PreSkillShellCommand")
    return deny("Cannot preview injected shell effects. Use a direct edit.");
function mightMutateStateDir(cmd: string): boolean {
  const STATE_DIR_RE = /(?:^|[\s"'`(/=:])\.code-assist(?:$|[\s"'`)/;:])/;
  if (!STATE_DIR_RE.test(cmd)) return false;

  type ShellSegment = { raw: string; unquoted: string; hasSubst: boolean };
  const segments: ShellSegment[] = [];
  let raw = "";
  let unquoted = "";
  let hasSubst = false;
  let quote: "'" | '"' | null = null;
  const flush = () => {
    if (raw.trim()) segments.push({ raw: raw.trim(), unquoted, hasSubst });
    raw = "";
    unquoted = "";
    hasSubst = false;
  };
  for (let i = 0; i < cmd.length; i++) {
    const ch = cmd[i];
    const next = cmd[i + 1] ?? "";
    if (quote === "'") {
      raw += ch;
      if (ch === "'") quote = null;
      continue;
    }
    if (quote === '"') {
      raw += ch;
      if (ch === "\\" && next) {
        raw += next;
        i++;
      } else if (ch === '"') {
        quote = null;
      } else if (ch === "`" || (ch === "$" && next === "(")) {
        hasSubst = true;
      }
      continue;
    }
    if (ch === "\\" && next) {
      raw += ch + next;
      unquoted += " ";
      i++;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      raw += ch;
      unquoted += " ";
      continue;
    }
    if ((ch === "&" && next === "&") || (ch === "|" && next === "|")) {
      flush();
      i++;
      continue;
    }
    if (ch === ";" || ch === "|" || ch === "\n") {
      flush();
      continue;
    }
    if (ch === "`" || (ch === "$" && next === "(")) hasSubst = true;
    raw += ch;
    unquoted += ch;
  }
  if (quote !== null) return true;
  flush();

  const SAFE_BINS = new Set([
    "cat", "head", "tail", "grep", "egrep", "fgrep", "rg", "ls", "ll",
    "wc", "stat", "file", "echo", "printf", "pwd", "test", "[",
    "realpath", "readlink", "dirname", "basename", "du", "tree",
    "diff", "cmp", "true", "false", "jq",
  ]);
  const SAFE_XARGS = new Set(["grep", "rg", "cat", "head", "tail", "ls", "wc", "stat", "file"]);
  const SAFE_GIT = new Set([
    "log", "status", "diff", "show", "ls-files", "ls-tree", "blame",
    "grep", "check-ignore", "rev-parse", "add", "commit",
  ]);
  const GIT_VALUE_FLAGS = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--super-prefix"]);
  const FIND_UNSAFE = new Set(["-delete", "-exec", "-execdir", "-ok", "-okdir", "-fprint", "-fprint0", "-fprintf", "-fls"]);

  const tokenize = (s: string): string[] => {
    const out: string[] = [];
    let cur = "";
    let q: "'" | '"' | null = null;
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      const next = s[i + 1] ?? "";
      if (q === "'") {
        if (ch === "'") q = null;
        else cur += ch;
      } else if (q === '"') {
        if (ch === "\\" && next) {
          cur += next;
          i++;
        } else if (ch === '"') q = null;
        else cur += ch;
      } else if (ch === "'" || ch === '"') {
        q = ch;
      } else if (/\s/.test(ch)) {
        if (cur) {
          out.push(cur);
          cur = "";
        }
      } else {
        cur += ch;
      }
    }
    if (cur) out.push(cur);
    return out;
  };

  let stateDepth = 0;
  let touchedState = false;
  for (const seg of segments) {
    if (seg.hasSubst && (STATE_DIR_RE.test(seg.raw) || stateDepth > 0 || touchedState)) {
      return true;
    }
    const tokens = tokenize(seg.raw);
    let i = 0;
    while (i < tokens.length) {
      const t = tokens[i].replace(/^\(+/, "");
      if (t !== tokens[i]) tokens[i] = t;
      if (!tokens[i]) {
        i++;
        continue;
      }
      if (tokens[i] === "env" || tokens[i] === "command" || /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[i])) {
        i++;
        continue;
      }
      break;
    }
    const bin = (tokens[i] ?? "").replace(/\)+$/, "");
    const cleanUnquoted = seg.unquoted
      .replace(/(?:^|\s)\d*>&\d+/g, " ")
      .replace(/(?:^|\s)(?:\d*|&)>\s*\/dev\/null\b/g, " ");
    const hasRedirect = /[>]|<\(/.test(cleanUnquoted);
    const refsState = STATE_DIR_RE.test(seg.raw);

    if (bin === "cd") {
      if (hasRedirect && (refsState || stateDepth > 0)) return true;
      const target = (tokens[i + 1] === "--" ? tokens[i + 2] : tokens[i + 1])?.replace(/\)+$/, "") ?? "";
      if (!target || target === "~" || (target.startsWith("~/") && !refsState)) {
        stateDepth = 0;
      } else if (target === "-") {
        return true;
      } else {
        const parts = target.split("/").filter(Boolean);
        let d = target.startsWith("/") ? 0 : stateDepth;
        for (const p of parts) {
          if (p === ".") continue;
          if (p === "..") d = Math.max(0, d - 1);
          else if (p === ".code-assist") d = 1;
          else if (d > 0) d++;
        }
        stateDepth = d;
      }
      if (stateDepth > 0) touchedState = true;
      continue;
    }

    if (bin === "xargs" && (touchedState || refsState || stateDepth > 0)) {
      let j = i + 1;
      while (j < tokens.length && tokens[j].startsWith("-")) j++;
      if (!SAFE_XARGS.has(tokens[j] ?? "") || hasRedirect) return true;
      continue;
    }

    if (!refsState && stateDepth === 0) continue;
    touchedState = true;
    if (hasRedirect) return true;

    if (SAFE_BINS.has(bin)) continue;
    if (bin === "find" && !tokens.slice(i + 1).some((t) => FIND_UNSAFE.has(t))) {
      continue;
    }
    if (
      bin === "sed" &&
      tokens.some((t) => t === "-n") &&
      !tokens.some((t) => /^-.*i/.test(t) || t === "--in-place")
    ) {
      continue;
    }
    if (bin === "git") {
      let j = i + 1;
      while (j < tokens.length) {
        const t = tokens[j];
        if (GIT_VALUE_FLAGS.has(t)) {
          j += 2;
          continue;
        }
        if (t.startsWith("-")) {
          j++;
          continue;
        }
        break;
      }
      if (SAFE_GIT.has(tokens[j] ?? "")) continue;
    }
    return true;
  }
  return false;
}

  if (hook === "PreToolUse" && !["Write", "Edit"].includes(tool)) {
    if (!["Bash", "PowerShell", "NotebookEdit"].includes(tool))
      stop("Unexpected tool");
    const cmd =
      typeof event.tool_input?.command === "string"
        ? event.tool_input.command
        : "";
    if ((tool === "Bash" || tool === "PowerShell") && mightMutateStateDir(cmd)) {
      return deny(
        "Shell command may modify .code-assist state or configuration. Review before running.",
        "ask",
      );
    }
    if (activeCfg.confirmShell) {
      return deny(
        "Final file contents are unavailable. Review command effects or use Write/Edit.",
        "ask",
      );
    }
    return;
  }
  // A retry must retain observed violations without inheriting unrelated
  // edits made between turns. Keep the evidence needed to match gaps.
  // Concurrent edits can each pass against the same snapshot while their
  // combined result fails. Keep only digests until the next prompt or stop.
  type Preview = { before: string | null; after: string };
  type Previews = Record<string, Preview>;
  type Checkpoint = {
    report: Report;
    pending: Finding[];
    revision: string;
    view: string;
    files: Record<string, string>;
    previews: Previews;
    policyBaseline?: {
      rawSql: RawSqlFinding[];
      standards: StandardFinding[];
      dts?: DtsFinding[];
      composition?: CompositionFinding[];
    };
  };
  function fingerprint(files: Record<string, string>, undo?: Previews) {
    const entries: [string, string][] = [];
    for (const file of Object.keys(files).sort()) {
      const value = hash(files[file]);
      const preview = undo?.[hash(file)];
      if (preview && preview.after === value) {
        if (preview.before !== null) entries.push([file, preview.before]);
      } else entries.push([file, value]);
    }
    return digest(entries);
  }
  const revision = digest([
    6,
    integrity,
    cfg,
    policy ?? null,
    hash(fs.readFileSync(path.join(__dirname, "engine.cjs"), "utf8")),
  ]);
  // A missing or damaged copy only costs time.
  try {
    const known = store.get("analysis");
    if (known?.revision === revision && known.checksum === digest(known.payload))
      latest = known.payload;
  } catch {
    latest = undefined;
  }
  const stored = latest;
  const remember = () => {
    if (!latest || latest === stored) return;
    const payload = {
      ...latest,
      report: { ...latest.report, evaluations: openPasses(latest.report) },
    };
    store.set("analysis", { revision, checksum: digest(payload), payload });
  };
  let snapshotBaseline: { payload?: Checkpoint; checksum?: string } | undefined;
  let baselineRefreshNote: string | undefined;
  function baseline(allowRevisionRefresh = false): Checkpoint | undefined {
    snapshotBaseline = store.get("baseline");
    const data = snapshotBaseline;
    if (data === undefined) return;
    if (!data?.payload || data.checksum !== digest(data.payload))
      return stop("Stale or damaged session baseline. Start a new session.");
    if (data.payload.revision !== revision) {
      if (!allowRevisionRefresh)
        return stop("Stale or damaged session baseline. Start a new session.");
      const priorPending = Array.isArray(data.payload.pending)
        ? data.payload.pending.length
        : 0;
      baselineRefreshNote = priorPending
        ? `Session baseline refreshed after configuration, pack, or engine update (${priorPending} prior finding(s) superseded).`
        : "Session baseline refreshed after configuration, pack, or engine update.";
      return;
    }
    return data.payload;
  }
  const policyPrior = (
    from: Checkpoint | undefined,
    files: Record<string, string>,
  ): PolicyPrior | undefined =>
    from?.policyBaseline && {
      report: from.report,
      changed: changes(from, digests(files)),
      rawSql: from.policyBaseline.rawSql,
      composition: from.policyBaseline.composition ?? [],
    };
  function checkpoint(payload: Checkpoint) {
    return { payload, checksum: digest(payload) };
  }
  function capture(
    r: Report,
    files: Record<string, string>,
    previous?: Checkpoint,
    previews: Previews = {},
  ) {
    const view = fingerprint(files);
    // Accept unrelated between-turn changes as usual. Only recover a batch
    // when reversing exact proposed bytes reconstructs the entire old view.
    const recovered =
      previous &&
      view !== previous.view &&
      Object.keys(previous.previews).length > 1 &&
      fingerprint(files, previous.previews) === previous.view;
    const outstanding = recovered
      ? reconcile(previous.report, r, previous.pending).pending
      : previous?.pending;
    const { accepted, pending } =
      previous && outstanding?.length
        ? reconcile(previous.report, r, outstanding, true)
        : { accepted: r.findings, pending: [] };
    const polBase = !hasActivePolicy
      ? undefined
      : previous?.view === view && previous.policyBaseline
        ? { dts: [], composition: [], ...previous.policyBaseline }
        : policySnapshot(
            files,
            safeReadMap()?.map,
            false,
            undefined,
            policyPrior(previous, files),
          );
    store.replace(
      "baseline",
      snapshotBaseline,
      checkpoint({
        revision,
        view,
        files: digests(files),
        previews,
        pending,
        ...(polBase
          ? {
              policyBaseline: {
                rawSql: polBase.rawSql,
                standards: polBase.standards,
                dts: polBase.dts,
                composition: polBase.composition,
              },
            }
          : {}),
        report: {
          ...r,
          findings: accepted,
          scans: [],
          evaluations: openPasses(r),
          methods: [],
          kept: [],
          map: r.map.filter(
            (x) => x.kind === "owner" || x.kind === "implementation",
          ),
        },
      }),
    );
    return pending.length;
  }
  if (hook === "SessionStart" || hook === "UserPromptSubmit") {
    const previous = baseline(true);
    const files = view();
    const r = current(files);
    remember();
    const pending =
      hook === "UserPromptSubmit" || !previous
        ? capture(r, files, previous)
        : previous.pending.length;
    if (hook === "SessionStart" && previous)
      store.verify("baseline", snapshotBaseline);
    const mapNote =
      hook === "SessionStart" && activeCfg.autoUpdateMap
        ? refreshMap(files)
        : undefined;
    const map = reviewed(root);
    const status = !map
      ? "No reviewed map."
      : hash(JSON.stringify(map)) === hash(JSON.stringify(r.map))
        ? "Reviewed map matches."
        : "Reviewed map differs. Ask the owner to review it.";
    const notes = [
      ...new Set(
        r.bindings.filter((b) => !b.otherMajor).map((b) => doc(b.pack)),
      ),
    ];
    return context(
      [
        "Code-assist active.",
        ...(baselineRefreshNote ? [baselineRefreshNote] : []),
        ...(syncNote ? [syncNote] : []),
        ...(mapNote ? [mapNote] : []),
        ...(pending
          ? [String(pending) + " unresolved change(s) from the previous check."]
          : []),
        status,
        ...(activeCfg.documentation
          ? notes.map((n) => "Before editing, use Read on " + n)
          : []),
        ...gapSummary(r.unknown.filter((x) => x.stopped)).slice(0, 5),
        ...gapSummary(r.unknown.filter((x) => !x.stopped)).slice(0, 2),
        ...(hook === "SessionStart" ? limits(files) : []),
      ].join(" "),
    );
  }
  if (hook === "PreToolUse") {
    const args = event.tool_input;
    const file = target(root, args.file_path, extra, documents);
    if (
      !file ||
      (!analyzedFile(file, documents) &&
        !(tool === "Write" && extra.some((ext) => file.endsWith("." + ext))))
    )
      return context("Outside the source analysis domain.");
    const before = view(file);
    const left = leftOut(before, file, activeCfg.exclude);
    if (left) return context(left);
    const previous = baseline();
    const beforeView = fingerprint(before);
    const reuseBaseline = Boolean(
      previous && previous.pending.length === 0 && beforeView === previous.view,
    );
    const known = latest && !changes(latest, digests(before)).length;
    const a = !known && reuseBaseline ? previous!.report : run(before);
    reports.set(before, a);
    const beforeAnalysis = latest;
    const proposed = overlay(before, file, tool, args);
    // A manifest or a lock file is data, however long its lines are.
    if (!/\.(json|ya?ml|lock)$/.test(file) && compiledText(proposed[file]))
      return context("Bundled or binary file, not checked.");
    const b = run(proposed);
    // An edit must not switch the check of its package off.
    const { stopped, packs: lost } = switchedOff(a, b, proposed, packs);
    // A manifest can change before the package manager writes the lock file.
    if (lost.length && path.posix.basename(file) !== "package.json")
      append(stopped, [
        ...lost,
        "Change package.json first, or let the package manager write the lock file",
      ]);
    if (stopped.length) {
      latest = beforeAnalysis;
      return deny("This edit stops the check. " + stopped.join(". "));
    }
    const packByName = new Map(packs.map((p) => [p.name, p]));
    const extractSpecifiers = (text: string | undefined): string[] => {
      if (!text) return [];
      const specs: string[] = [];
      const staticRe =
        /(?:^|[^\w$])(?:import|export)\s+(?:[^'"\n]*?\s+from\s+)?['"]([^'"]+)['"]/gm;
      const callRe = /(?:^|[^\w$])(?:require|import)\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
      for (const re of [staticRe, callRe]) {
        for (const m of text.matchAll(re)) if (m[1]) specs.push(m[1]);
      }
      return specs;
    };
    const fileSpecs = new Set([
      ...extractSpecifiers(before[file]),
      ...extractSpecifiers(proposed[file]),
    ]);
    const fileBasename = path.posix.basename(file);
    const inConsumer = (consumer: string) =>
      consumer === "" ||
      consumer === "." ||
      file === consumer ||
      file.startsWith(consumer + "/");
    const ruleToPack = new Map<string, string>();
    for (const binding of [...a.bindings, ...b.bindings]) {
      for (const ruleId of binding.rules) ruleToPack.set(ruleId, binding.pack);
    }
    const touchedByPack = new Set<string>();
    for (const rep of [a, b]) {
      for (const f of rep.findings) if (f.file === file) touchedByPack.add(f.pack);
      for (const e of rep.evaluations) {
        if (e.file === file) {
          const pName = ruleToPack.get(e.rule);
          if (pName) touchedByPack.add(pName);
        }
      }
    }
    const isRelevantPack = (packName: string, consumer: string): boolean => {
      if (!inConsumer(consumer)) return false;
      const p = packByName.get(packName);
      if (!p) return false;
      if (touchedByPack.has(packName)) return true;
      if (fileBasename === "package.json") return true;
      if (p.scope || p.files?.trees?.length || p.files?.views) return true;
      const configs = [
        ...(p.ownership?.configs ?? []),
        ...(p.files?.configs ?? []),
        ...(p.manifest?.document ? [p.manifest.document.file] : []),
      ];
      if (configs.includes(fileBasename)) return true;
      if (p.files?.pathExtensions?.some((ext) => file.endsWith("." + ext)))
        return true;
      const modules = new Set<string>([p.dependency]);
      for (const s of p.selectors ?? []) {
        if (!s.from) continue;
        for (const mod of Array.isArray(s.from) ? s.from : [s.from])
          modules.add(mod);
      }
      for (const spec of fileSpecs) {
        for (const mod of modules) {
          if (spec === mod || spec.startsWith(mod + "/")) return true;
        }
      }
      return false;
    };
    const needed = new Set(
      [...a.bindings, ...b.bindings]
        .filter(
          (binding) =>
            !binding.otherMajor &&
            (binding.rules.some((id) => !binding.unverifiedRules.includes(id)) ||
              Boolean(packByName.get(binding.pack)?.bestPractices?.length)) &&
            isRelevantPack(binding.pack, binding.consumer),
        )
        .map((x) => x.pack),
    );
    if (activeCfg.documentation) {
      const missing = [...needed].filter(
        (id) => store.get("read-" + id) !== integrity[id].doc,
      );
      if (missing.length)
        return deny(
          "Before editing, use Read on each complete release note in " +
            missing.map(doc).join(", "),
        );
    }
    const diff = compare(a, b);
    verify(before, file);
    const eligible =
      !diff.added.length &&
      analyzedFile(file, documents) &&
      proposed[file] !== before[file] &&
      (!previous || beforeView === previous.view);
    const previews = eligible
      ? {
          ...previous?.previews,
          [hash(file)]: {
            before: Object.hasOwn(before, file) ? hash(before[file]) : null,
            after: hash(proposed[file]),
          },
        }
      : undefined;
    if (!previous) capture(a, before, undefined, previews);
    else if (previews)
      store.replace(
        "baseline",
        snapshotBaseline,
        checkpoint({ ...previous, previews }),
      );
    else store.verify("baseline", snapshotBaseline);
    // The next hook starts from the files as they are after this decision.
    if (diff.added.length) latest = beforeAnalysis;
    remember();
    if (diff.added.length) {
      appendPanelEvent(process.env.CLAUDE_PLUGIN_DATA, root, {
        type: "block",
        rule: diff.added[0].rule,
      });
      return deny(brief(diff, { showUnknown: true }));
    }
    if (hasActivePolicy) {
      const cachedMap = safeReadMap()?.map;
      const beforePolRaw =
        reuseBaseline && previous?.policyBaseline
          ? {
              rawSql: previous.policyBaseline.rawSql,
              standards: previous.policyBaseline.standards,
              dts: previous.policyBaseline.dts ?? [],
              composition: previous.policyBaseline.composition ?? [],
              map: cachedMap,
            }
          : policySnapshot(before, cachedMap, false, file);
      const afterPol = policySnapshot(
        proposed,
        beforePolRaw.map ?? cachedMap,
        true,
        file,
      );
      const scopedConsumer = afterPol.consumer;
      const beforePol =
        reuseBaseline && previous?.policyBaseline && scopedConsumer !== undefined
          ? {
              ...beforePolRaw,
              rawSql: beforePolRaw.rawSql.filter(
                (f) => f.consumer === scopedConsumer,
              ),
              dts: beforePolRaw.dts.filter((f) => f.consumer === scopedConsumer),
              composition: beforePolRaw.composition.filter(
                (f) => f.consumer === scopedConsumer,
              ),
              standards: beforePolRaw.standards.filter(
                (f) => f.consumer === scopedConsumer,
              ),
            }
          : beforePolRaw;
      const addedPolicy = diffPolicy(beforePol, afterPol);
      if (addedPolicy.length) {
        const decision = addedPolicy.some((f) => f.enforce === "deny")
          ? "deny"
          : "ask";
        if (decision === "deny") {
          appendPanelEvent(process.env.CLAUDE_PLUGIN_DATA, root, {
            type: "block",
            rule: addedPolicy[0].rule,
          });
        }
        return deny(formatPolicyFindings(addedPolicy), decision);
      }
    }
    const home = owner(
      b.inputs!.map((x) => x.consumer).sort((x, y) => y.length - x.length),
      file,
    );
    const open = b.unknown.filter(
      (x) => x.stopped && (x.file ? x.file === file : x.consumer === home),
    );
    return context(
      [
        ...gapSummary(open),
        ...switchedOff(previous?.report ?? a, b, proposed, packs, home)
          .packs.slice(0, 5)
          .map((x) => "Not checked: " + x),
        brief(diff, {
          showUnknown: Boolean(activeCfg.showUnknown),
          previousUnknown: a.unknown,
        }),
      ]
        .filter(Boolean)
        .join("\n"),
    );
  }
  if (hook === "PostToolUse" || hook === "TaskCompleted" || hook === "Stop") {
    // Reserve publication before reading the baseline. Otherwise an overlapping
    // prompt can accept the edit while this hook is still evaluating it.
    let currentFiles: Record<string, string> | undefined;
    let prevPolicyBaseline: Checkpoint["policyBaseline"];
    let prior: PolicyPrior | undefined;
    let prevUnknown: Report["unknown"] = [];
    let off: ReturnType<typeof switchedOff> = { stopped: [], packs: [] };
    const { diff, hidden } = store.update("baseline", () => {
      const previous = baseline();
      if (!previous) stop("No baseline. Cannot determine novelty.");
      prevUnknown = previous.report.unknown;
      currentFiles = view();
      if (fingerprint(currentFiles) !== previous.view) {
        prevPolicyBaseline = previous.policyBaseline;
        prior = policyPrior(previous, currentFiles);
      }
      if (
        hook === "PostToolUse" &&
        !["Write", "Edit"].includes(tool) &&
        previous.pending.length === 0 &&
        Object.keys(previous.previews).length === 0 &&
        fingerprint(currentFiles) === previous.view
      ) {
        return {
          expected: snapshotBaseline,
          contents: undefined,
          result: {
            diff: { added: [], advisory: [], uncertain: [], unknown: [], reuse: [] },
            pending: [],
            accepted: [],
            hidden: 0,
          },
        };
      }
      const now = current(currentFiles);
      off = switchedOff(previous.report, now, currentFiles, packs);
      const result = reconcile(previous.report, now, previous.pending);
      return {
        expected: snapshotBaseline,
        contents:
          digest(result.pending) !== digest(previous.pending) ||
          (hook !== "PostToolUse" && Object.keys(previous.previews).length > 0)
            ? checkpoint({
                ...previous,
                pending: result.pending,
                previews: hook === "PostToolUse" ? previous.previews : {},
              })
            : undefined,
        result,
      };
    });
    remember();
    const addedPolicy =
      hook !== "PostToolUse" && hasActivePolicy && prevPolicyBaseline && currentFiles
        ? diffPolicy(
            prevPolicyBaseline,
            policySnapshot(
              currentFiles,
              safeReadMap()?.map,
              true,
              undefined,
              prior,
            ),
          )
        : [];
    const policyDenied = addedPolicy.some((f) => f.enforce === "deny");
    const mapNote =
      activeCfg.autoUpdateMap &&
      !diff.added.length &&
      !policyDenied &&
      (hook !== "PostToolUse" || ["Write", "Edit"].includes(tool))
        ? refreshMap(currentFiles ?? view())
        : undefined;
    // PreToolUse already showed a similar method for the edit that brings it.
    const shown =
      hook === "PostToolUse" && !["Write", "Edit"].includes(tool)
        ? diff
        : { ...diff, reuse: [] };
    // PreToolUse already refused or reported this for the edit that does it.
    const direct =
      hook === "PostToolUse" && ["Write", "Edit"].includes(tool);
    const msg = [
      ...(direct
        ? []
        : [
            ...off.stopped.map((x) => "The check is switched off. " + x),
            ...off.packs.slice(0, 5).map((x) => "Not checked: " + x),
          ]),
      brief(shown, {
        showUnknown: Boolean(activeCfg.showUnknown),
        previousUnknown: prevUnknown,
      }),
      ...(addedPolicy.length ? [formatPolicyFindings(addedPolicy)] : []),
      ...(mapNote ? [mapNote] : []),
      ...(hidden
        ? [
            String(hidden) +
              " previously observed change(s) cannot be verified yet.",
          ]
        : []),
    ]
      .filter(Boolean)
      .join("\n");
    if (hook === "PostToolUse") return context(msg);
    if (
      (diff.added.length || policyDenied || off.stopped.length) &&
      !event.stop_hook_active
    )
      stop(msg);
    if (msg) output({ systemMessage: msg });
    return;
  }
  stop("Unknown hook event");
  }
}
try {
  main();
} catch (e) {
  const message = (e instanceof Error ? e.message : "Invalid input").slice(
    0,
    1500,
  );
  process.stderr.write("code-assist: " + message + "\n");
  process.exitCode = 2;
}
