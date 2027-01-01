import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { CompositionFinding, DtsFinding, RawSqlFinding } from "./engine";
import { loadPacks, packLocation } from "./pack";
import {
  cacheRoot,
  checkRevisionUpdates,
  initRevisionProject,
  initDefaultProject,
  loadRevisionPacks,
  readRevisionLock,
  syncRevisionLock,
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
import { challenge, claim, managed, profile } from "./managed-rules";
import { ownerUpdate, policyEpoch, readRulePolicy, ruleList, ruleDecision, ruleAudit } from "./rule-policy";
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
import { parsePolicy, readPolicy, writePolicy } from "./policy";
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
import { owner } from "./packages";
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
import { summarize, gapSummary, switchedOff, brief } from "./cli/summary";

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
    if (run.status === 0 || run.status === 4)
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
function main() {
  const mode = process.argv[2] ?? "check";
  const event = mode === "hook" ? JSON.parse(fs.readFileSync(0, "utf8")) : null;
  const root = path.resolve(
    event ? process.env.CLAUDE_PROJECT_DIR || event.cwd : process.cwd(),
  );
  let verifyTransition: ReturnType<typeof claim>;
  if ((event?.hook_event_name === "PostToolUse" || event?.hook_event_name === "PostToolUseFailure") &&
      ["Write", "Edit"].includes(event.tool_name)) {
    const dir = managed(root);
    if (dir) verifyTransition = claim(dir, event);
    if (event.hook_event_name === "PostToolUseFailure") return;
  }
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
  const rulesMode = mode === "policy" && process.argv[3] === "rule";
  if (mode === "policy" && process.argv[3] === "profile") {
    output(profile(root));
    return;
  }
  if (mode === "policy" && process.argv[3] === "enroll") {
    if (process.argv.length !== 4 || !config(root)) stop("Initialize project before owner enrollment");
    output(ownerUpdate(root));
    return;
  }
  if (rulesMode && process.argv.length > 5 && !managed(root))
    stop("Rule changes require an enrolled owner terminal");
  if (mode === "policy" && !rulesMode) {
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
    const revision = readRevisionLock(root);
    if (revision) {
      const { inspectReleases } = require("./engine.cjs") as typeof import("./engine");
      const options = {
        root, consumers: inspectReleases(readManifestFiles(root)),
        channelUrl: revision.channelUrl, publicKey: curCfg?.registry?.publicKey,
        timeoutMs: opts?.timeoutMs ?? curCfg?.registry?.timeoutMs,
        offline: opts?.offline, autoSync: curCfg?.registry?.autoSync,
      };
      if (!apply) {
        const status = await checkRevisionUpdates(options);
        return { updated: false, message: status.hasUpdate
          ? "code-assist · pack updates available: " + [...status.updatedPacks, ...status.newPacks].join(", ")
          : "code-assist · packs are current." };
      }
      const result = await initRevisionProject(options);
      if (result.missing.length) throw Error("Missing revisions: " + result.missing.join(", "));
      writePackUpdateStatus(root, {
        checkedAt: new Date().toISOString(), lockedRelease: result.release,
        latestRelease: result.release, latestUrl: revision.channelUrl,
        updatedPacks: [], newPacks: [], hasUpdate: false,
      });
      return {
        updated: result.release !== revision.release || result.changes.length > 0,
        message: "code-assist · " + result.release + " · " +
          (result.changes.join(", ") || "packs are current"),
      };
    }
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
      if (!curCfg?.enabled || hours <= 0 || !(readRevisionLock(root) ?? readPacksLock(root))) return;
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
      if (action === "rule" || !consumePanelGrant(dataDir, action)) {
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
        const revision = readRevisionLock(root);
        const initialize = revision ? initRevisionProject : initDefaultProject;
        const task = revision || (!readPacksLock(root) && (!curCfg?.registry || curCfg.registry.url === DEFAULT_REGISTRY.url))
          ? initialize({
              root, consumers: consumerInfo, channelUrl: revision?.channelUrl,
              publicKey: curCfg?.registry?.publicKey, timeoutMs: curCfg?.registry?.timeoutMs,
              offline: actionArgs.includes("--offline"), autoSync: true,
            })
          : initProject({
          root,
          consumers: consumerInfo,
          baseUrl: reg.url,
          release: reg.release,
          indexSha256: reg.indexSha256,
          publicKey: reg.publicKey,
          timeoutMs: curCfg?.registry?.timeoutMs,
          offline: actionArgs.includes("--offline"),
          autoSync: true,
        });
        task.then((res) => {
            if ("fallback" in res && res.fallback) process.stdout.write(res.fallback + "\n");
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
    const channel = flag("--channel");
    const revision = readRevisionLock(root);
    const migrate = process.argv.includes("--migrate");
    const legacy = !revision && readPacksLock(root);
    if (migrate && hasCustomCli && !channel) stop("Cannot migrate using legacy registry flags");
    if (channel && (!cliPublicKey || cliUrl || cliRelease || cliSha))
      stop("Use --channel with --public-key only");
    if (legacy && channel && !migrate) stop("Use init --migrate to retain the legacy lock and create a revision lock");
    if (revision && hasCustomCli && !channel) stop("Project already uses a revision lock");
    if (channel || migrate || revision || (!legacy && !hasCustomCli && (!cfg?.registry || cfg.registry.url === DEFAULT_REGISTRY.url))) {
      const { inspectReleases } = require("./engine.cjs") as typeof import("./engine");
      const initialize = channel || migrate || revision ? initRevisionProject : initDefaultProject;
      initialize({
        root, consumers: inspectReleases(readManifestFiles(root)),
        channelUrl: channel ?? revision?.channelUrl,
        publicKey: cliPublicKey ?? (revision ? cfg?.registry?.publicKey : undefined),
        timeoutMs: cfg?.registry?.timeoutMs, offline: process.argv.includes("--offline"),
        autoSync: process.argv.includes("--auto-sync") || cfg?.registry?.autoSync,
      }).then(res => {
        output({
          ...res,
          ...(legacy && {warning: "Legacy clients use the old lock and ignore rule policy. Upgrade all clients."}),
          ...(!process.argv.includes("--no-report") && !res.missing.length && {report: reportAfterInit(root,480_000)}),
        });
        if (res.missing.length) process.exitCode = 3;
      }).catch(fail);
      return;
    }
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
  if (!cfg && (rulesMode || (event && managed(root)))) stop("Managed project must remain initialized");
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
  let revisionLock = readRevisionLock(root);
  let existingLock = revisionLock ? undefined : readPacksLock(root);
  const syncRevision = (lock: NonNullable<typeof revisionLock>, offline = false) =>
    syncRevisionLock({lock, offline, publicKey: activeRunCfg.registry?.publicKey,
      timeoutMs: activeRunCfg.registry?.timeoutMs});
  if (mode === "sync") {
    const offline = process.argv.includes("--offline");
    const task = revisionLock ? syncRevision(revisionLock, offline) : existingLock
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
      ((revisionLock || existingLock) &&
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
        (revisionLock || existingLock) &&
        hours > 0 &&
        isPackUpdateDue(readPackUpdateStatus(root), hours)
      ) {
        try {
          const upd = await performPackUpdate(true, {
            timeoutMs: Math.min(activeRunCfg.registry?.timeoutMs ?? 8000, 8000),
          });
          if (upd.updated) {
            if (revisionLock) revisionLock = readRevisionLock(root);
            else existingLock = readPacksLock(root);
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
        const res = revisionLock ? await syncRevision(revisionLock) : existingLock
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
  const revisions = revisionLock
    ? loadRevisionPacks(revisionLock, undefined, activeCfg.registry?.publicKey)
    : undefined;
  const cached = revisions ? undefined : existingLock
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
  const packs = revisions?.packs ?? cached?.packs ?? loadPacks(bundledPacksDir);
  const revisionFor = revisions && ((consumer: string, dependency: string) => {
    const key = revisions.lock.consumers[consumer]?.dependencies?.[dependency]?.pack;
    const pack = key && revisions.byRevision.get(key);
    return key && pack ? {key, pack} : undefined;
  });
  const packByKey = revisions?.byRevision ?? new Map(packs.map(p => [p.name, p]));
  const revisionKeys = new Map([...packByKey].map(([key,pack])=>[pack,key]));
  const packsForConsumer = revisions && ((consumer: string) =>
    Object.values(revisions.lock.consumers[consumer]?.dependencies ?? {})
      .flatMap(row => row.pack ? [revisions.byRevision.get(row.pack)!] : []));
  const mapInputs = {
    packs, packsForConsumer,
    revisionKey: (pack: (typeof packs)[number]) => revisionKeys.get(pack)!,
  };
  const bindingKey = ({consumer,pack}: {consumer:string; pack:string}) => {
    if (!revisions) return pack;
    const match = Object.values(revisions.lock.consumers[consumer]?.dependencies ?? {})
      .find(d => d.pack && revisions.byRevision.get(d.pack)?.name === pack);
    if (!match?.pack) throw Error("Missing locked revision for " + pack);
    return match.pack;
  };
  const guidesDir = cached ? cached.guidesDir : __dirname;
  const integrity: Record<string, { pack: string; doc: string; path?: string }> =
    revisions || cached
      ? Object.fromEntries(
          [...packByKey].map(([key,p]) => [
            key,
            {
              pack: hash(JSON.stringify(p)),
              doc: (revisions ?? cached!).guideHashes[key] ?? "",
              path: packLocation(p),
            },
          ]),
        )
      : JSON.parse(
          fs.readFileSync(path.join(__dirname, "integrity.json"), "utf8"),
        );
  if (
    !revisions && !cached &&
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
    revisionLock?.release ?? existingLock?.release ?? activeCfg.registry?.release ?? DEFAULT_REGISTRY.release;
  const policy = readPolicy(root);
  const epoch = policyEpoch(root);
  const rulePolicy = readRulePolicy(root);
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
    const map = hasStandardsPolicy || (hasRawSqlPolicy && revisions && includeSuggestions)
      ? updateProjectMapIncremental(files, mapSeed, {
          packRelease,
          budget: activeCfg.budget,
          ...mapInputs,
          mapConfig: policy?.map,
        }).map
      : undefined;
    const scanned = scanPolicy(files, packs, policy, {
      packsForConsumer,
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
      { packRelease, budget: activeCfg.budget, ...mapInputs, mapConfig: policy?.map },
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
  const revisionNotes = () => [
    ...(revisionLock?.incompatible.length
      ? ["No compatible pack for this engine: " + revisionLock.incompatible.join(", ")] : []),
    ...(revisionLock?.unresolved.length
      ? ["Unresolved release evidence at sync: " + revisionLock.unresolved.join(", ")] : []),
    ...(revisionLock && fs.existsSync(path.join(root, ".code-assist/packs-lock.json"))
      ? ["Legacy clients use a separate lock and ignore rule preferences. Upgrade all clients."] : []),
  ];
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
    ].filter((name) => !revisionLock?.incompatible.includes(name) && !revisionLock?.unresolved.some(x => x.endsWith(':' + name)) && !known.has(name) && !name.startsWith("@types/"));
  };
  const unchecked = (report: Report, files: Record<string, string>) => {
    const names = withoutPack(report, files);
    const other = [
      ...new Set(
        report.bindings
          .filter((b) => b.otherMajor)
          .map((b) => {
            const pack = packByKey.get(bindingKey(b))!;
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
    majors.push(...revisionNotes());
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
            { ...activeCfg, revisionFor, dtsRoot: root, partial: true, rulePolicy, listRules: rulesMode },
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
    if (epoch !== policyEpoch(root) || digest(rulePolicy ?? null) !== digest(readRulePolicy(root) ?? null))
      stop("Rule policy changed during analysis");
    if (!revisionLock && digest(existingLock ?? null) !== digest(readPacksLock(root) ?? null))
      stop("Legacy pack lock changed during analysis");
    if (digest(revisionLock ?? null) !== digest(readRevisionLock(root) ?? null))
      stop("Pack lock changed during analysis");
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
      byRevision: revisions?.byRevision,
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
        ...revisionNotes(),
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
  if (rulesMode) {
    const key = process.argv[4];
    const rows = ruleList(current().bindings, rulePolicy);
    if (process.argv.length > 5) {
      const action = process.argv[5];
      if (process.argv.length !== 6 || !key || !rows.some(row => row.key === key && (row.active || action === "default")))
        stop("Expected one known rule or a retired override to reset");
      checkSettings();
      output(ownerUpdate(root, key, action));
    } else output({rules: key ? rows.filter(row => row.key === key) : rows});
    return;
  }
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
            ...mapInputs,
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
    else if (diff.ask?.length) process.exitCode = 4;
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
        ...mapInputs,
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
          packsForConsumer,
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
        findings: result.findings.filter(f => ["deny", "advisory"].includes(ruleDecision(f))),
        policyFindings: [
          ...policyFindings,
          ...result.findings.filter(f => ruleDecision(f) === "ask").map(f =>
            ({ ...f, enforce: "ask" as const, message: "Pending owner decision. " + f.message })),
        ],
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
        result.findings.some((f) => ruleDecision(f) === "deny") ||
        policyFindings.some((f) => f.enforce === "deny");
      process.exitCode = denied ? 1 : result.findings.some(f => ruleDecision(f) === "ask")
        ? 4 : result.unknown.length ? 3 : 0;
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
        ? hasStandards || (hasRawSqlPolicy && revisions)
          ? updateProjectMapIncremental(checked, safeReadMap()?.map, {
              packRelease,
              budget: activeCfg.budget,
              ...mapInputs,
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
              packsForConsumer,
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
      const pending = result.findings.filter(f => ruleDecision(f) === "ask");
      output({...saveReport(files, result, policyFindings), ...(pending.length ? {pending} : {})});
      if (pending.length) process.exitCode = 4;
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
              ...ruleAudit(result),
              inputs: undefined,
              methods: undefined,
              kept: undefined,
              ...(policyFindings.length ? { policyFindings } : {}),
              ...(notes.length ? { notes } : {}),
            },
    );
    if (mode === "check") {
      const denied =
        result.findings.some((f) => ruleDecision(f) === "deny") ||
        policyFindings.some((f) => f.enforce === "deny");
      process.exitCode = denied ? 1 : result.findings.some(f => ruleDecision(f) === "ask")
        ? 4 : result.unknown.length ? 3 : 0;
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
  const doc = (id: string) => path.join(
    revisions?.guideDirs.get(id) ?? guidesDir, packByKey.get(id)!.name + ".md");
  const receipt = (id: string) => "read-" + (revisions ? hash(id) : id);
  if (hook === "PostToolUse" && tool === "Read") {
    const f = event.tool_response?.file;
    for (const [key,p] of packByKey) {
      if (
        event.tool_input?.file_path !== doc(key) ||
        typeof f?.content !== "string"
      )
        continue;
      const expected = integrity[key].doc;
      if (hash(f.content) === expected || hash(f.content + "\n") === expected) {
        store.set(receipt(key), expected);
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
    // Separate from the prompt baseline used by ordinary enforcement.
    transition?: { view: string; sequence: number; live: Finding[] };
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
    revisionLock ?? null,
    cfg,
    policy ?? null,
    rulePolicy ?? null, epoch, existingLock ?? null,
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
  // Allocate exact occurrences, never a reusable allowance by rule or subject.
  function retainLive(live: Finding[], candidates: Finding[]) {
    const counts = new Map<string, number>();
    for (const f of live) counts.set(digest(f), (counts.get(digest(f)) ?? 0) + 1);
    return candidates.filter(f => {
      const key = digest(f);
      const n = counts.get(key) ?? 0;
      if (!n) return false;
      counts.set(key, n - 1);
      return true;
    });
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
    const due = [...(outstanding ?? []), ...(previous?.transition?.live ?? [])];
    const { accepted, pending: unresolved } =
      previous && due.length
        ? reconcile(previous.report, r, due, true)
        : { accepted: r.findings, pending: [] };
    const live = new Set(retainLive(previous?.transition?.live ?? [],
      unresolved.filter(f => r.findings.includes(f))));
    const pending = unresolved.filter(f => !live.has(f));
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
        ...(previous?.transition && {transition: {
          view, sequence: previous.transition.sequence + 1, live: [...live],
        }}),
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
        r.bindings.filter((b) => !b.otherMajor).map((b) => doc(bindingKey(b))),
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
        ...(hook === "SessionStart" ? [...limits(files), ...revisionNotes()] : []),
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
      previous && !previous.transition && previous.pending.length === 0 && beforeView === previous.view,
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
    const { stopped, packs: lost } = switchedOff(a, b, proposed, packs, undefined, revisions?.byRevision);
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
      const p = packByKey.get(bindingKey({consumer, pack: packName}));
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
              Boolean(packByKey.get(bindingKey(binding))?.bestPractices?.length)) &&
            isRelevantPack(binding.pack, binding.consumer),
        )
        .map(bindingKey),
    );
    if (activeCfg.documentation) {
      const missing = [...needed].filter(
        (id) => store.get(receipt(id)) !== integrity[id].doc,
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
    const askNotes: string[] = [];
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
        if (decision === "deny" || !diff.ask?.length)
          return deny(formatPolicyFindings(addedPolicy), decision);
        askNotes.push(formatPolicyFindings(addedPolicy));
      }
    }
    if (diff.ask?.length) {
      const dir = managed(root);
      const reason = [brief(diff), ...askNotes].join("\n");
      if (!dir || (previous && (previous.transition?.view ?? previous.view) !== beforeView))
        return deny(reason + "\nPending owner decision. Start a verified manual session on the current view.");
      verify(before,file);
      const nonce = challenge(dir,event,{root,revision,before:beforeView,
        sequence:previous?.transition?.sequence ?? 0,after:fingerprint(proposed),findings:diff.ask});
      if (!nonce) return deny(reason + "\nPending owner decision. Unsupported or repeated request.");
      return deny(reason + "\nReview this edit once. Request " + nonce, "ask");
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
        ...switchedOff(previous?.report ?? a, b, proposed, packs, home, revisions?.byRevision)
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
        !previous.transition && previous.pending.length === 0 &&
        Object.keys(previous.previews).length === 0 &&
        fingerprint(currentFiles) === previous.view
      ) {
        return {
          expected: snapshotBaseline,
          contents: undefined,
          result: {
            diff: { added: [], advisory: [], uncertain: [], unknown: [], reuse: [] } as ReturnType<typeof compare>,
            pending: [],
            accepted: [],
            hidden: 0,
          },
        };
      }
      const now = current(currentFiles);
      off = switchedOff(previous.report, now, currentFiles, packs, undefined, revisions?.byRevision);
      // A post event alone has no authority. Only a previously challenged,
      // exact transition inside the enrolled manual profile can be acknowledged.
      const result = reconcile(previous.report, now, previous.pending);
      const dir = managed(root);
      if (dir) {
        const before = previous.transition?.view ?? previous.view;
        const sequence = previous.transition?.sequence ?? 0;
        const after = fingerprint(currentFiles);
        const asks = result.diff.ask ?? [];
        const live = new Set(retainLive(previous.transition?.live ?? [], asks));
        const remaining = asks.filter(f => !live.has(f));
        const outstanding = new Set(retainLive(previous.pending, remaining));
        const fresh = remaining.filter(f => !outstanding.has(f));
        if (hook === "PostToolUse" && ["Write", "Edit"].includes(tool)) {
          if (fresh.length && event.tool_response && typeof event.tool_response === "object" &&
              verifyTransition?.({root, revision, before, after, sequence, findings: fresh})) {
            for (const f of fresh) live.add(f);
          }
        }
        if (live.size) {
          result.pending = result.pending.filter(f => !live.has(f));
          const pendingAsk = asks.filter(f => !live.has(f));
          if (pendingAsk.length) result.diff.ask = pendingAsk;
          else delete result.diff.ask;
        }
        // Any observed removal retires its receipt. Even a return to identical
        // bytes must not revive a challenge from an earlier transition.
        return {expected: snapshotBaseline, contents: checkpoint({
          ...previous, pending: result.pending, previews: {},
          transition: {view: after, sequence: sequence + 1, live: [...live]},
        }), result};
      }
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
      (diff.added.length || diff.ask?.length || policyDenied || off.stopped.length) &&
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
