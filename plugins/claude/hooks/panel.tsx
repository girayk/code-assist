// The code-assist band: a compact AbovePrompt bar that shows this project's
// code-assist state, initializes packs, runs analyze, and edits settings and
// policy rules by click. Every mutating click writes a single-use human grant
// (`grant.json`) before invoking `dist/cli.cjs panel run`; Claude has no tool
// that can press a panel button, and without the grant the CLI changes nothing.
import { atom, read, update } from "claude-code";
import type { EngineInterface as Ctx, Register } from "claude-code";

type Enforce = "off" | "ask" | "deny";
type ViewMode =
  | "compact"
  | "details"
  | "analyze"
  | "packs"
  | "settings"
  | "rules";
type AnalyzeFilter = "all" | "blocking" | "policy" | "unknown";
type PackFilter = "active" | "deps" | "catalog";
type RuleListId = "prepositions" | "customVerbs" | "nouns" | "forbiddenVerbs";
type ExemptionId = "aliases" | "rawSqlAllowIn" | "exemptRepos" | "exemptMethods";

type PanelPackItem = {
  name: string;
  dependency: string;
  version: string;
  active: boolean;
  rules: number;
  blocking: number;
  advisory: number;
  hasUpdate: boolean;
  packUrl: string;
  docsUrl: string;
  upstreamUrl?: string;
};

type PanelDepItem = {
  name: string;
  version: string;
  pack?: string;
  active: boolean;
};

type PanelFindingItem = {
  rule: string;
  file: string;
  line: number;
  message: string;
  enforce?: "ask" | "deny";
  advisory?: boolean;
};

type PanelUnknownItem = {
  rule?: string;
  file?: string;
  line?: number;
  reason: string;
};

type AnalyzeSnapshot = {
  at: string;
  blocking: PanelFindingItem[];
  advisory: PanelFindingItem[];
  policy: PanelFindingItem[];
  unknown: PanelUnknownItem[];
  totals: {
    blocking: number;
    advisory: number;
    policy: number;
    unknown: number;
  };
  map: {
    mode: "single" | "sharded";
    files: number;
    records: number;
  };
};

type PanelState = {
  project: string;
  projectName: string;
  initialized: boolean;
  hasConfig: boolean;
  hasLock: boolean;
  hasPolicy: boolean;
  hasComposition: boolean;
  stack: string[];
  packsCount: number;
  packRelease?: string;
  signed: boolean;
  config: {
    enabled: boolean;
    documentation: boolean;
    autoSync: boolean;
    autoUpdateMap: boolean;
    autoUpdateHours: number;
    confirmShell: boolean;
    showUnknown: boolean;
  };
  packUpdate: {
    hasUpdate: boolean;
    lockedRelease?: string;
    latestRelease?: string;
    updatedPacks: string[];
    newPacks: string[];
    checkedAt?: string;
    due: boolean;
  };
  shardMode: "auto" | "sharded" | "single";
  standards: {
    naming: Enforce;
    vocabulary: Enforce;
    ownerReturn: Enforce;
    rawSql: Enforce;
    reuseHint: "off" | "ask";
    dtsContracts: Enforce;
    composition: Enforce;
  };
  ruleLists: {
    prepositions: string[];
    customVerbs: string[];
    nouns: string[];
    forbiddenVerbs: string[];
  };
  exemptions: {
    aliases: string[];
    rawSqlAllowIn: string[];
    repositories: string[];
    methods: string[];
  };
  map: {
    exists: boolean;
    mode: "single" | "sharded";
    files: number;
    records: number;
  };
  today: {
    guidesRead: number;
    blocks: number;
    lastBlockRule: string;
  };
  packs: PanelPackItem[];
  projectDeps: PanelDepItem[];
  lastAnalyze: AnalyzeSnapshot | null;
};

const panel = atom(
  { plugin: "code-assist", key: "panel" } as const,
  null as PanelState | null,
  { shape: "panel-5" },
);
const view = atom(
  { plugin: "code-assist", key: "view" } as const,
  "compact" as ViewMode,
);
const analyzeFilter = atom(
  { plugin: "code-assist", key: "analyzeFilter" } as const,
  "all" as AnalyzeFilter,
);
const packFilter = atom(
  { plugin: "code-assist", key: "packFilter" } as const,
  "active" as PackFilter,
);
const selectedPack = atom(
  { plugin: "code-assist", key: "selectedPack" } as const,
  null as string | null,
);
const packExpanded = atom(
  { plugin: "code-assist", key: "packExpanded" } as const,
  false,
);
const editing = atom(
  { plugin: "code-assist", key: "editing" } as const,
  null as RuleListId | null,
);
type PackRuleRow = {
  key: string;
  active: boolean;
  consumer?: string;
  installed?: string;
  packVersion?: string;
  evidence?: string;
  evidenceVersion?: string;
  publisher?: string;
  override?: string;
  effective?: string;
};
const packRules = atom(
  { plugin: "code-assist", key: "packRules" } as const,
  { project: "", rows: [] as PackRuleRow[], start: 0, filter: "" },
);
const result = atom({ plugin: "code-assist", key: "result" } as const, "");
const busy = atom({ plugin: "code-assist", key: "busy" } as const, false);

const RULE_META: Record<
  RuleListId,
  {
    title: string;
    listLabel: string;
    placeholder: string;
    enforceKey: "naming" | "vocabulary";
  }
> = {
  prepositions: {
    title: "Allowed prepositions in method names",
    listLabel: "Prepositions",
    placeholder: "add a preposition, e.g. With",
    enforceKey: "naming",
  },
  customVerbs: {
    title: "Custom domain verbs allowed",
    listLabel: "Custom verbs",
    placeholder: "add a verb, e.g. approve",
    enforceKey: "naming",
  },
  nouns: {
    title: "Approved project vocabulary nouns",
    listLabel: "Domain nouns",
    placeholder: "add a noun, e.g. animal",
    enforceKey: "vocabulary",
  },
  forbiddenVerbs: {
    title: "Forbidden verb synonyms (verb=replacement)",
    listLabel: "Forbidden verbs",
    placeholder: "e.g. fetch=get",
    enforceKey: "naming",
  },
};

const EXEMPTION_ROWS: readonly {
  id: ExemptionId;
  field: keyof PanelState["exemptions"];
  title: string;
  placeholder: string;
}[] = [
  {
    id: "aliases",
    field: "aliases",
    title: "Vocabulary aliases (alias=canonical)",
    placeholder: "e.g. creature=animal",
  },
  {
    id: "rawSqlAllowIn",
    field: "rawSqlAllowIn",
    title: "Raw SQL allowIn globs",
    placeholder: "e.g. **/migrations/**",
  },
  {
    id: "exemptRepos",
    field: "repositories",
    title: "Repository ownership exemptions",
    placeholder: "add a repository class name",
  },
  {
    id: "exemptMethods",
    field: "methods",
    title: "Exempt method names",
    placeholder: "add Class.method or method name",
  },
];

const RULE_STYLE =
  ".d{stroke:#1f1e1d;stroke-opacity:.12}@media (prefers-color-scheme:dark){.d{stroke:#fff;stroke-opacity:.14}}";
const HRULE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="1" viewBox="0 0 1000 1" preserveAspectRatio="none"><style>${RULE_STYLE}</style><line class="d" x1="0" y1="0.5" x2="1000" y2="0.5"/></svg>`;
const VRULE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="1" height="44" viewBox="0 0 1 44"><style>${RULE_STYLE}</style><line class="d" x1="0.5" y1="2" x2="0.5" y2="42"/></svg>`;

const SHARD_CYCLE: readonly ("auto" | "sharded" | "single")[] = [
  "auto",
  "sharded",
  "single",
];
const UPDATE_HOURS_CYCLE: readonly number[] = [0, 3, 12, 24];

function normDir(p: string | undefined): string {
  if (!p) return "";
  const trimmed = p.replace(/\/+$/, "");
  return trimmed || "/";
}

function isProjectDir(p: string, home: string | undefined): boolean {
  if (!p || p === "/") return false;
  if (home && normDir(home) === p) return false;
  return true;
}

async function resolveProjectDir($: Ctx, cwdOverride?: string): Promise<string> {
  const env = await $.process.hookEnv();
  const raw = cwdOverride || env.CLAUDE_PROJECT_DIR || (await $.session.cwd());
  const norm = normDir(raw);
  return isProjectDir(norm, env.HOME) ? norm : "";
}

async function runCli($: Ctx, args: string[], cwdOverride?: string) {
  const env = await $.process.hookEnv();
  const project = await resolveProjectDir($, cwdOverride);
  if (!project) return "";
  const ran = await $.process.run(
    [
      "node",
      "--max-old-space-size=8192",
      `${$.plugin.root}/dist/cli.cjs`,
      ...args,
    ],
    {
      cwd: project,
      env: { ...env, CLAUDE_PROJECT_DIR: project },
      timeoutMs: 290000,
    },
  );
  return `${ran.stdout}${ran.exitCode ? `\n${ran.stderr}` : ""}`.trim();
}

async function refresh($: Ctx, allowAutoUpdate = false, cwdOverride?: string) {
  const env = await $.process.hookEnv();
  const project = await resolveProjectDir($, cwdOverride);
  if (!project) return;
  const data = env.CLAUDE_PLUGIN_DATA ?? "";
  const args = data ? ["panel", "state", data] : ["panel", "state"];
  const out = await runCli($, args, project);
  if (!out) return;
  try {
    const next: PanelState = JSON.parse(out);
    await update($, panel, () => next);
    if (allowAutoUpdate && next.packUpdate?.due) {
      const upd = await runCli($, ["panel", "auto-update"], project);
      if (upd) await update($, result, () => upd.split("\n")[0] ?? "");
      const out2 = await runCli($, args, project);
      try {
        await update($, panel, () => JSON.parse(out2) as PanelState);
      } catch {}
    }
  } catch {
    await update($, result, () => `Could not read code-assist state: ${out}`);
  }
}

async function runAction($: Ctx, action: string, args: string[] = []) {
  const env = await $.process.hookEnv();
  const data = env.CLAUDE_PLUGIN_DATA ?? "";
  if (!data) {
    await update($, result, () => "code-assist · missing plugin data directory.");
    return;
  }
  await update($, busy, () => true);
  await update($, result, () =>
    action === "init"
      ? "code-assist · initializing project packs…"
      : action === "analyze"
        ? "code-assist · analyzing project and updating map…"
        : action === "update-packs"
          ? "code-assist · verifying and updating signed packs…"
          : action === "check-updates"
            ? "code-assist · checking for signed pack updates…"
            : `code-assist · running ${action}…`,
  );
  try {
    await $.fs.write(
      `${data}/grant.json`,
      JSON.stringify({
        action,
        at: Date.now(),
      }),
    );
    const out = await runCli($, ["panel", "run", data, action, ...args]);
    await update($, result, () => out.split("\n")[0] ?? "");
    await refresh($);
  } finally {
    await update($, busy, () => false);
  }
}

function plural(count: number, one: string, many = `${one}s`) {
  return `${count} ${count === 1 ? one : many}`;
}

function buildFixPrompt(item: {
  rule: string;
  file?: string;
  line?: number;
  msg: string;
}): string {
  const loc = item.file
    ? `${item.file}${item.line ? `:${item.line}` : ""}`
    : "this project";
  return `Fix ${item.rule} in ${loc} — ${item.msg}`;
}

function buildFixAllPrompt(
  items: readonly { rule: string; file?: string; line?: number; msg: string }[],
): string {
  const lines = items.slice(0, 12).map((it, i) => {
    const loc = it.file
      ? `${it.file}${it.line ? `:${it.line}` : ""}`
      : "project";
    return `${i + 1}. [${it.rule}] ${loc} — ${it.msg}`;
  });
  return `Fix these code-assist findings:\n${lines.join("\n")}`;
}

async function fillPrompt($: Ctx, text: string) {
  await $.prompt.fill({ text, mode: "replace" });
  await update(
    $,
    result,
    () => "Fix prompt pasted into the input box — review and press Enter.",
  );
}

async function shareGap(
  $: Ctx,
  item: { rule: string; file?: string; line?: number; msg: string },
) {
  const env = await $.process.hookEnv();
  const data = env.CLAUDE_PLUGIN_DATA ?? "";
  if (!data) {
    await update($, result, () => "code-assist · missing plugin data directory.");
    return;
  }
  await $.fs.write(
    `${data}/grant.json`,
    JSON.stringify({ action: "share-gap", at: Date.now() }),
  );
  const out = await runCli($, [
    "panel",
    "run",
    data,
    "share-gap",
    item.rule,
    item.file ?? "",
    item.line ? String(item.line) : "",
    item.msg,
  ]);
  await $.prompt.fill({ text: out, mode: "replace" });
  await update(
    $,
    result,
    () =>
      "Sanitized gap report drafted in the input box — review before opening the link (nothing sent).",
  );
}

export const register: Register = (on) => {
  on("session.start", async ($, e, next) => {
    const res = await next(e);
    const startCwd =
      (res && typeof res === "object" && "cwd" in res && typeof res.cwd === "string"
        ? res.cwd
        : undefined) || (typeof e.cwd === "string" ? e.cwd : undefined);
    await refresh($, true, startCwd);
    return res;
  });

  on("turn.complete", async ($, e, next) => {
    await refresh($, true);
    return next(e);
  });

  on("ui.render", { component: "AbovePrompt" }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e);
    const below = await next(e).catch(() => undefined);
    const { Box, Text, Button, Input, Link } = $.ui.resolve(e);
    const Svg = e.surface === "desktop" ? $.ui.resolve(e).Svg : undefined;
    const width = e.surface === "terminal" ? e.props.bodyColumns : undefined;
    const gap = e.surface === "terminal" ? 0 : 1;
    const stack = (mine: NonNullable<typeof below>) =>
      below ? <Box flexDirection="column">{mine}{below}</Box> : mine;

    let s = await read($, panel);
    const liveProject = await resolveProjectDir($);
    if (liveProject && (!s || normDir(s.project) !== liveProject)) {
      await refresh($, false, liveProject);
      s = await read($, panel);
    }
    if (!s || (liveProject && normDir(s.project) !== liveProject)) {
      return stack(
        <Box flexDirection="row" alignItems="center" gap={2} width={width}>
          <Text>
            <Text color="inactive">●</Text> code-assist
          </Text>
          <Text dimColor>Waiting for first message…</Text>
        </Box>,
      );
    }

    const shown = await read($, view);
    const filter = await read($, analyzeFilter);
    const pFilter = await read($, packFilter);
    const pSelected = await read($, selectedPack);
    const pExpanded = await read($, packExpanded);
    const editId = await read($, editing);
    const last = await read($, result);
    const isBusy = await read($, busy);

    const ruleState = await read($, packRules);
    const matching = ruleState.project === liveProject
      ? ruleState.rows.filter(row => row.key.toLowerCase().includes(ruleState.filter))
      : [];
    const loadRules = async () => {
      await update($, busy, () => true);
      try {
        const out = await runCli($, ["policy", "rule"], liveProject);
        const { rules } = JSON.parse(out) as { rules?: PackRuleRow[] };
        await update($, packRules, previous => ({
          project: liveProject, rows: rules ?? [],
          start: previous.project === liveProject ? previous.start : 0,
          filter: previous.project === liveProject ? previous.filter : "",
        }));
      } catch {
        await update($, packRules, () => ({project: "", rows: [], start: 0, filter: ""}));
        await update($, result, () => "Could not load pack rules. Run policy rule for details.");
      } finally {
        await update($, busy, () => false);
      }
    };
    const show = async (to: ViewMode) => {
      await update($, result, () => "");
      if (to !== "rules") await update($, editing, () => null);
      await update($, view, () => to);
      if (to === "rules") await loadRules();
    };

    const runAnalyze = async () => {
      await update($, view, () => "analyze");
      await runAction($, "analyze");
    };

    const mapText = s.map.exists
      ? s.map.mode === "sharded"
        ? `${plural(s.map.files, "shard")} · ${s.map.records} rec`
        : `map.jsonl · ${s.map.records} rec`
      : "no map yet";

    const totals = s.lastAnalyze?.totals ?? null;
    const totalFindings = totals ? totals.blocking + totals.policy : 0;
    const dotColor = !s.initialized || !s.config.enabled
      ? "inactive"
      : totals && totals.blocking > 0
        ? "warning"
        : "success";
    const dot = <Text color={dotColor}>●</Text>;

    const hRule = () =>
      Svg ? (
        <Svg source={HRULE_SVG} alt="" height={1} />
      ) : (
        <Text dimColor wrap="truncate-end">
          {"─".repeat(e.props.bodyColumns)}
        </Text>
      );

    const vRule = () =>
      Svg ? <Svg source={VRULE_SVG} alt="" width={1} height={44} /> : null;

    const header = (title: string, actions: JSX.Element[]) => (
      <Box flexDirection="column" gap={0}>
        <Box flexDirection="row" alignItems="center" gap={2}>
          <Text>
            {dot} <Text bold>code-assist</Text> <Text dimColor>· {title}</Text>
          </Text>
          <Box flexGrow={1} />
          {actions}
        </Box>
        {hRule()}
      </Box>
    );

    const boolRow = (
      key: string,
      isOn: boolean,
      title: string,
      text: string,
      onFlip: () => unknown,
      actions: JSX.Element[] = [],
    ) => (
      <Box key={key} flexDirection="row" alignItems="center" gap={2}>
        <Button
          key={key}
          label={isOn ? "On" : "Off"}
          {...(isOn
            ? { variant: "primary" as const }
            : { plain: true as const, dimColor: true })}
          onPress={onFlip}
        />
        <Box flexDirection="column" flexGrow={1}>
          <Text bold>{title}</Text>
          <Text dimColor wrap="truncate-end">
            {text}
          </Text>
        </Box>
        {actions}
      </Box>
    );

    const enforceRow = (
      key: string,
      current: Enforce,
      title: string,
      text: string,
      modes: readonly Enforce[],
      target: string,
    ) => (
      <Box key={key} flexDirection="row" alignItems="center" gap={2}>
        <Box flexDirection="row" gap={1}>
          {modes.map((m) => (
            <Button
              key={`${key}-${m}`}
              label={m === "off" ? "Off" : m}
              {...(current === m
                ? { variant: "primary" as const }
                : { plain: true as const, dimColor: true })}
              onPress={() =>
                current === m ? undefined : runAction($, "enforce", [target, m])
              }
            />
          ))}
        </Box>
        <Box flexDirection="column" flexGrow={1}>
          <Text bold>{title}</Text>
          <Text dimColor wrap="truncate-end">
            {text}
          </Text>
        </Box>
      </Box>
    );

    // 1. COMPACT BAR (with 1-click Initialize when uninitialized)
    if (shown === "compact") {
      if (!s.initialized) {
        return stack(
          <Box flexDirection="row" alignItems="center" gap={2} width={width}>
            <Button key="open" plain onPress={() => show("details")}>
              {dot} code-assist
            </Button>
            <Text dimColor>
              {isBusy
                ? "Initializing project packs…"
                : "Not initialized for this project"}
            </Text>
            <Box flexGrow={1} />
            <Button
              key="init"
              variant="primary"
              label={isBusy ? "Initializing…" : "Initialize"}
              onPress={() => (isBusy ? undefined : runAction($, "init"))}
            />
            <Button
              key="details"
              plain
              label="Details"
              onPress={() => show("details")}
            />
          </Box>,
        );
      }
      const analyzeText = s.lastAnalyze
        ? totalFindings > 0
          ? plural(totalFindings, "finding")
          : "Clean"
        : "Not analyzed";
      const analyzeColor = !s.lastAnalyze
        ? undefined
        : totalFindings > 0
          ? ("warning" as const)
          : ("success" as const);
      return stack(
        <Box flexDirection="row" alignItems="center" gap={2} width={width}>
          <Button key="open" plain onPress={() => show("details")}>
            {dot} code-assist
          </Button>
          <Button key="compact-status" plain onPress={() => show("analyze")}>
            <Text bold color={analyzeColor} dimColor={!s.lastAnalyze}>
              {analyzeText}
            </Text>
          </Button>
          <Button key="compact-packs" plain onPress={() => show("packs")}>
            <Text dimColor>{plural(s.packsCount, "pack")}</Text>
          </Button>
          <Text dimColor>{s.today.guidesRead} read</Text>
          {!s.packUpdate?.hasUpdate && (
            <Text
              dimColor={s.today.blocks === 0}
              color={s.today.blocks > 0 ? "error" : undefined}
            >
              {s.today.blocks} blocked
            </Text>
          )}
          <Box flexGrow={1} />
          {s.packUpdate?.hasUpdate && (
            <Button
              key="update-packs"
              variant="primary"
              label={isBusy ? "Updating…" : "↑ Update"}
              onPress={() => (isBusy ? undefined : runAction($, "update-packs"))}
            />
          )}
          <Button
            key="analyze"
            plain
            dimColor={!isBusy}
            label={isBusy ? "…" : "↻"}
            onPress={() => (isBusy ? undefined : runAnalyze())}
          />
          <Button
            key="details"
            plain
            label="Details"
            onPress={() => show("details")}
          />
        </Box>,
      );
    }

    // 2. DETAILS VIEW (3 columns + Analyze / Rules / Settings / Compact)
    const showUnknown = Boolean(s.config.showUnknown);
    const analyzeSub = !s.lastAnalyze
      ? "click Analyze to scan"
      : showUnknown
        ? `${totals!.blocking} fw · ${totals!.policy} policy · ${totals!.unknown} gap`
        : `${totals!.blocking} fw · ${totals!.policy} policy`;
    const analyzeTone = !s.lastAnalyze
      ? undefined
      : totalFindings === 0
        ? ("success" as const)
        : ("warning" as const);

    const renderAnalyzeRows = () => {
      if (!s.lastAnalyze) {
        return (
          <Box flexDirection="row" alignItems="center" gap={2}>
            <Text dimColor>
              No analysis snapshot yet. Run Analyze to scan consumers and update
              the project map.
            </Text>
            <Button
              key="analyze-first"
              variant="primary"
              label={isBusy ? "Analyzing…" : "↻ Run Analyze"}
              onPress={() => (isBusy ? undefined : runAnalyze())}
            />
          </Box>
        );
      }
      const snap = s.lastAnalyze;
      const activeFilter: AnalyzeFilter =
        !showUnknown && filter === "unknown" ? "all" : filter;
      const items: {
        badge: string;
        tone: "error" | "warning";
        rule: string;
        file?: string;
        line?: number;
        head: string;
        msg: string;
        fixable: boolean;
      }[] = [];
      if (activeFilter === "all" || activeFilter === "blocking") {
        for (const f of snap.blocking) {
          items.push({
            badge: "BLOCK",
            tone: "error",
            rule: f.rule,
            file: f.file,
            line: f.line,
            head: `${f.rule} ${f.file}:${f.line}`,
            msg: f.message,
            fixable: true,
          });
        }
      }
      if (activeFilter === "all" || activeFilter === "policy") {
        for (const f of snap.policy) {
          items.push({
            badge: f.enforce === "deny" ? "DENY" : "ASK",
            tone: f.enforce === "deny" ? "error" : "warning",
            rule: f.rule,
            file: f.file,
            line: f.line,
            head: `${f.rule} ${f.file}:${f.line}`,
            msg: f.message,
            fixable: true,
          });
        }
      }
      if (showUnknown && (activeFilter === "all" || activeFilter === "unknown")) {
        for (const u of snap.unknown) {
          items.push({
            badge: "GAP",
            tone: "warning",
            rule: u.rule ?? "UNKNOWN",
            file: u.file,
            line: u.line,
            head: `${u.rule ?? "UNKNOWN"}${u.file ? ` ${u.file}${u.line ? `:${u.line}` : ""}` : ""}`,
            msg: u.reason,
            fixable: false,
          });
        }
      }
      const fixableItems = items.filter((it) => it.fixable);
      const visible = items.slice(0, 8);
      const hiddenCount = items.length - visible.length;
      const allCount =
        snap.totals.blocking +
        snap.totals.policy +
        (showUnknown ? snap.totals.unknown : 0);
      const tabs: readonly (readonly [AnalyzeFilter, string])[] = showUnknown
        ? [
            ["all", `All (${allCount})`],
            ["blocking", `Framework (${snap.totals.blocking})`],
            ["policy", `Policy (${snap.totals.policy})`],
            ["unknown", `Unknown (${snap.totals.unknown})`],
          ]
        : [
            ["all", `All (${allCount})`],
            ["blocking", `Framework (${snap.totals.blocking})`],
            ["policy", `Policy (${snap.totals.policy})`],
          ];
      return (
        <Box flexDirection="column" gap={gap}>
          <Box flexDirection="row" gap={2}>
            <Text color={snap.totals.blocking ? "error" : "success"} bold>
              Framework: {snap.totals.blocking} blocking
            </Text>
            <Text color={snap.totals.policy ? "warning" : "success"} bold>
              Policy: {snap.totals.policy}
            </Text>
            {showUnknown && (
              <Text color={snap.totals.unknown ? "warning" : undefined}>
                Unknown: {snap.totals.unknown}
              </Text>
            )}
            <Text dimColor>
              Map:{" "}
              {snap.map.mode === "sharded"
                ? `${plural(snap.map.files, "shard")} · ${snap.map.records} rec`
                : `${snap.map.records} rec`}
            </Text>
          </Box>
          <Box flexDirection="row" alignItems="center" gap={1}>
            {tabs.map(([id, label]) => (
              <Button
                key={`filter-${id}`}
                label={label}
                {...(activeFilter === id
                  ? { variant: "primary" as const }
                  : { plain: true as const, dimColor: true })}
                onPress={() => update($, analyzeFilter, () => id)}
              />
            ))}
            <Box flexGrow={1} />
            {fixableItems.length > 0 && (
              <Button
                key="fix-all"
                plain
                label="Fix all"
                onPress={() => fillPrompt($, buildFixAllPrompt(fixableItems))}
              />
            )}
          </Box>
          {visible.length === 0 ? (
            <Text color="success" bold>
              ✓ Clean — no findings in this view.
            </Text>
          ) : (
            <Box flexDirection="column" gap={e.surface === "terminal" ? 0 : 1}>
              {visible.map((it, idx) => (
                <Box
                  key={`finding-${idx}`}
                  flexDirection="row"
                  alignItems="center"
                  gap={2}
                >
                  <Box flexDirection="column" flexGrow={1}>
                    <Text wrap="truncate-end">
                      <Text color={it.tone} bold>
                        [{it.badge}]
                      </Text>{" "}
                      <Text bold>{it.head}</Text>
                    </Text>
                    <Text dimColor wrap="truncate-end">
                      {it.msg}
                    </Text>
                  </Box>
                  {it.fixable ? (
                    <Button
                      key={`fix-${idx}`}
                      plain
                      label="Fix"
                      onPress={() => fillPrompt($, buildFixPrompt(it))}
                    />
                  ) : (
                    <Button
                      key={`share-${idx}`}
                      plain
                      label="Share"
                      onPress={() => shareGap($, it)}
                    />
                  )}
                </Box>
              ))}
              {hiddenCount > 0 && (
                <Text dimColor>
                  +{hiddenCount} more — run /code-assist:analyze for the full list.
                </Text>
              )}
            </Box>
          )}
        </Box>
      );
    };

    const renderPacksView = () => {
      const allPacks = s.packs ?? [];
      const activePacks = allPacks.filter((p) => p.active);
      const deps = s.projectDeps ?? [];
      const coveredDeps = deps.filter((d) => d.active).length;
      const limit = pExpanded ? 200 : 12;

      return (
        <Box flexDirection="column" gap={gap}>
          <Box flexDirection="row" alignItems="center" gap={2}>
            <Text dimColor>
              {s.packRelease ? `release ${s.packRelease}` : "local packs"}
              {s.signed ? " · signed" : ""}
              {deps.length ? ` · ${coveredDeps}/${deps.length} deps covered` : ""}
            </Text>
          </Box>
          <Box flexDirection="row" alignItems="center" gap={1}>
            {(
              [
                ["active", `Active (${activePacks.length})`],
                ["deps", `Project deps (${deps.length})`],
                ["catalog", `Catalog (${allPacks.length})`],
              ] as const
            ).map(([id, label]) => (
              <Button
                key={`pfilter-${id}`}
                label={label}
                {...(pFilter === id
                  ? { variant: "primary" as const }
                  : { plain: true as const, dimColor: true })}
                onPress={async () => {
                  await update($, packFilter, () => id);
                  await update($, packExpanded, () => false);
                  await update($, selectedPack, () => null);
                }}
              />
            ))}
          </Box>

          {pFilter === "deps" ? (
            deps.length === 0 ? (
              <Text dimColor>No package.json dependencies found.</Text>
            ) : (
              <Box flexDirection="column" gap={0}>
                {deps.slice(0, limit).map((d, idx) => (
                  <Box key={`dep-${idx}`} flexDirection="row" alignItems="center" gap={2}>
                    <Text color={d.active ? "success" : undefined} dimColor={!d.active}>
                      {d.active ? "●" : "○"}
                    </Text>
                    <Text bold={d.active} dimColor={!d.active}>
                      {d.name}
                    </Text>
                    <Text dimColor>{d.version}</Text>
                    <Box flexGrow={1} />
                    <Text color={d.active ? "success" : undefined} dimColor={!d.active}>
                      {d.active ? d.pack : "no pack"}
                    </Text>
                  </Box>
                ))}
                {deps.length > limit && (
                  <Button
                    key="deps-more"
                    plain
                    dimColor
                    label={`Show all ${deps.length} dependencies`}
                    onPress={() => update($, packExpanded, () => true)}
                  />
                )}
              </Box>
            )
          ) : (
            (() => {
              const rows = pFilter === "active" ? activePacks : allPacks;
              if (rows.length === 0) {
                return (
                  <Text dimColor>
                    {pFilter === "active"
                      ? "No packs locked yet. Click Initialize to detect matching packs."
                      : "No cached catalog index found. Click Check or Update to fetch."}
                  </Text>
                );
              }
              return (
                <Box flexDirection="column" gap={0}>
                  {rows.slice(0, limit).map((p, idx) => {
                    const isOpen = pSelected === p.name;
                    const ruleText = p.active
                      ? `${plural(p.rules, "rule")}${p.blocking ? ` (${p.blocking} blk)` : ""}`
                      : "catalog";
                    return (
                      <Box key={`pk-${idx}`} flexDirection="column">
                        <Box flexDirection="row" alignItems="center" gap={2}>
                          <Text color={p.active ? "success" : undefined} dimColor={!p.active}>
                            {p.active ? "●" : "○"}
                          </Text>
                          <Text bold={p.active} dimColor={!p.active}>
                            {p.name}
                          </Text>
                          <Text dimColor>{p.version}</Text>
                          <Text dimColor wrap="truncate-end">
                            {p.dependency !== p.name ? p.dependency : ""}
                          </Text>
                          <Box flexGrow={1} />
                          {p.hasUpdate && <Text color="warning">↑ update</Text>}
                          <Text dimColor>{ruleText}</Text>
                          <Button
                            key={`pk-info-${idx}`}
                            plain
                            dimColor={!isOpen}
                            label={isOpen ? "Hide" : "Links"}
                            onPress={() =>
                              update($, selectedPack, () => (isOpen ? null : p.name))
                            }
                          />
                        </Box>
                        {isOpen && (
                          <Box flexDirection="row" alignItems="center" gap={2} paddingLeft={3}>
                            <Link href={p.packUrl} label="Pack ↗" />
                            <Link href={p.docsUrl} label="Docs ↗" />
                            {p.upstreamUrl && (
                              <Link href={p.upstreamUrl} label="GitHub ↗" />
                            )}
                          </Box>
                        )}
                      </Box>
                    );
                  })}
                  {rows.length > limit && (
                    <Button
                      key="packs-more"
                      plain
                      dimColor
                      label={`Show all ${rows.length} packs`}
                      onPress={() => update($, packExpanded, () => true)}
                    />
                  )}
                </Box>
              );
            })()
          )}
        </Box>
      );
    };

    const nextShard =
      SHARD_CYCLE[(SHARD_CYCLE.indexOf(s.shardMode) + 1) % SHARD_CYCLE.length] ??
      "auto";
    const curHours = s.config.autoUpdateHours ?? 0;
    const hoursIdx = UPDATE_HOURS_CYCLE.indexOf(curHours);
    const nextUpdateHours =
      UPDATE_HOURS_CYCLE[(hoursIdx === -1 ? 0 : hoursIdx + 1) % UPDATE_HOURS_CYCLE.length] ??
      0;
    const updateNames = [
      ...(s.packUpdate?.updatedPacks ?? []),
      ...(s.packUpdate?.newPacks ?? []),
    ];
    const updateLabel = updateNames.length
      ? `${updateNames.slice(0, 3).join(", ")}${updateNames.length > 3 ? ` +${updateNames.length - 3}` : ""}`
      : s.packUpdate?.latestRelease ?? "";

    return stack(
      <Box flexDirection="column" width={width} gap={gap}>
        {shown === "details" &&
          header(s.projectName, [
            ...(!s.initialized
              ? [
                  <Button
                    key="init-det"
                    variant="primary"
                    label={isBusy ? "Initializing…" : "Initialize"}
                    onPress={() => (isBusy ? undefined : runAction($, "init"))}
                  />,
                ]
              : []),
            ...(s.initialized && s.packUpdate?.hasUpdate
              ? [
                  <Button
                    key="update-packs-det"
                    variant="primary"
                    label={isBusy ? "Updating…" : "↑ Update"}
                    onPress={() =>
                      isBusy ? undefined : runAction($, "update-packs")
                    }
                  />,
                ]
              : []),
            <Button
              key="analyze-det"
              plain
              label={isBusy ? "Analyzing…" : "Analyze"}
              onPress={() => (isBusy ? undefined : runAnalyze())}
            />,
            <Button
              key="rules"
              plain
              label="Rules"
              onPress={() => show("rules")}
            />,
            <Button
              key="settings"
              plain
              label="Settings"
              onPress={() => show("settings")}
            />,
            <Button
              key="compact"
              plain
              label="Compact"
              onPress={() => show("compact")}
            />,
          ])}

        {shown === "details" && (
          <Box flexDirection="row" alignItems="center" gap={Svg ? 0 : 2}>
            <Box
              flexDirection="column"
              paddingRight={Svg ? 2 : 0}
              width={width === undefined ? "30%" : Math.floor(width * 0.3)}
            >
              <Text dimColor>findings</Text>
              <Button
                key="open-analyze-tile"
                plain
                onPress={() => show("analyze")}
              >
                <Text bold color={analyzeTone} wrap="truncate-end">
                  {!s.lastAnalyze
                    ? "Run analyze"
                    : totalFindings === 0
                      ? "Clean"
                      : plural(totalFindings, "finding")}
                </Text>
              </Button>
              <Text dimColor wrap="truncate-end">
                {analyzeSub}
              </Text>
            </Box>

            {vRule()}

            <Box
              flexDirection="column"
              paddingLeft={Svg ? 2 : 0}
              paddingRight={Svg ? 2 : 0}
              width={width === undefined ? "40%" : Math.floor(width * 0.4)}
            >
              <Text dimColor>packs</Text>
              <Button
                key="open-packs-tile"
                plain
                onPress={() => show("packs")}
              >
                <Text
                  bold
                  color={s.packUpdate?.hasUpdate ? "warning" : undefined}
                  wrap="truncate-end"
                >
                  {plural(s.packsCount, "pack")}
                  {s.packUpdate?.hasUpdate ? " · update" : ""}
                </Text>
              </Button>
              <Text
                dimColor={!s.packUpdate?.hasUpdate}
                color={s.packUpdate?.hasUpdate ? "warning" : undefined}
                wrap="truncate-end"
              >
                {s.packUpdate?.hasUpdate
                  ? `${updateLabel || s.packUpdate.latestRelease}`
                  : s.stack.join(" · ") || "click Initialize to lock packs"}
              </Text>
            </Box>

            {vRule()}

            <Box
              flexDirection="column"
              paddingLeft={Svg ? 2 : 0}
              width={width === undefined ? "30%" : Math.floor(width * 0.3)}
            >
              <Text dimColor>activity</Text>
              <Text bold wrap="truncate-end">
                <Text color="success">{s.today.guidesRead} read</Text>
                <Text dimColor> · </Text>
                <Text
                  dimColor={s.today.blocks === 0}
                  color={s.today.blocks > 0 ? "error" : undefined}
                >
                  {s.today.blocks} blocked
                </Text>
              </Text>
              <Text dimColor wrap="truncate-end">
                {mapText}
              </Text>
            </Box>
          </Box>
        )}

        {/* 2b. PACKS & DEPENDENCIES VIEW */}
        {shown === "packs" &&
          header("Packs", [
            ...(s.initialized && s.packUpdate?.hasUpdate
              ? [
                  <Button
                    key="update-packs-view"
                    variant="primary"
                    label={isBusy ? "Updating…" : "↑ Update"}
                    onPress={() =>
                      isBusy ? undefined : runAction($, "update-packs")
                    }
                  />,
                ]
              : []),
            <Button
              key="check-packs-view"
              plain
              label={isBusy ? "Checking…" : "Check"}
              onPress={() =>
                isBusy ? undefined : runAction($, "check-updates")
              }
            />,
            <Button
              key="packs-done"
              plain
              label="Done"
              onPress={() => show("details")}
            />,
          ])}
        {shown === "packs" && renderPacksView()}

        {/* 3. ANALYZE RESULTS VIEW */}
        {shown === "analyze" &&
          header("Analyze", [
            <Button
              key="run-analyze-now"
              variant="primary"
              label={isBusy ? "Analyzing…" : "↻ Run & Update Map"}
              onPress={() => (isBusy ? undefined : runAnalyze())}
            />,
            <Button
              key="back-details"
              plain
              label="‹ Details"
              onPress={() => show("details")}
            />,
          ])}
        {shown === "analyze" && renderAnalyzeRows()}

        {/* 4. SETTINGS VIEW */}
        {shown === "settings" &&
          header("Settings", [
            <Button
              key="done"
              plain
              label="Done"
              onPress={() => show("details")}
            />,
          ])}
        {shown === "settings" && (
          <Box flexDirection="column" gap={gap}>
            {!s.initialized && (
              <Box flexDirection="row" alignItems="center" gap={2}>
                <Button
                  key="init-settings"
                  variant="primary"
                  label={isBusy ? "Initializing…" : "Initialize"}
                  onPress={() => (isBusy ? undefined : runAction($, "init"))}
                />
                <Text dimColor>
                  Detect dependencies, lock matching packs, and enable guardrails
                </Text>
              </Box>
            )}
            {boolRow(
              "cfg-enabled",
              s.config.enabled,
              "Enable code-assist",
              "Master switch for deterministic hooks and checks in this project",
              () =>
                runAction($, "config", [
                  "enabled",
                  s.config.enabled ? "off" : "on",
                ]),
            )}
            {boolRow(
              "cfg-docs",
              s.config.documentation,
              "Pack guides",
              "Require reading each locked pack's version guide before editing code",
              () =>
                runAction($, "config", [
                  "documentation",
                  s.config.documentation ? "off" : "on",
                ]),
            )}
            <Box flexDirection="column" gap={gap} paddingLeft={4}>
              {boolRow(
                "cfg-autosync",
                s.config.autoSync,
                "Auto-sync packs",
                "Download matching packs from code-assist-packs on session start",
                () =>
                  runAction($, "config", [
                    "autoSync",
                    s.config.autoSync ? "off" : "on",
                  ]),
              )}
              <Box key="cfg-autoupdate-row" flexDirection="row" alignItems="center" gap={2}>
                <Button
                  key="cfg-autoupdate"
                  label={curHours === 0 ? "Off" : `${curHours}h`}
                  {...(curHours > 0
                    ? { variant: "primary" as const }
                    : { plain: true as const, dimColor: true })}
                  onPress={() =>
                    runAction($, "config", [
                      "autoUpdateHours",
                      String(nextUpdateHours),
                    ])
                  }
                />
                <Box flexDirection="column" flexGrow={1}>
                  <Text bold>Auto-update packs</Text>
                  <Text dimColor wrap="truncate-end">
                    {s.packUpdate?.hasUpdate
                      ? `Update available (${updateLabel || s.packUpdate.latestRelease}) · cycles Off / 3h / 12h / 24h`
                      : curHours > 0
                        ? `Checks signed pack updates every ${curHours}h${s.packRelease ? ` · ${s.packRelease}` : ""}`
                        : `Manual pack updates${s.packRelease ? ` · locked ${s.packRelease}` : ""} · click to set 3h / 12h / 24h`}
                  </Text>
                </Box>
                <Button
                  key="check-updates"
                  plain
                  label="Check now"
                  onPress={() =>
                    isBusy ? undefined : runAction($, "check-updates")
                  }
                />
                {s.packUpdate?.hasUpdate && (
                  <Button
                    key="update-packs-set"
                    variant="primary"
                    label={isBusy ? "Updating…" : "↑ Update"}
                    onPress={() =>
                      isBusy ? undefined : runAction($, "update-packs")
                    }
                  />
                )}
              </Box>
              {boolRow(
                "cfg-confirmshell",
                Boolean(s.config.confirmShell),
                "Confirm shell commands",
                "Require approval before every Bash/PowerShell call (.code-assist paths always ask)",
                () =>
                  runAction($, "config", [
                    "confirmShell",
                    s.config.confirmShell ? "off" : "on",
                  ]),
              )}
              {boolRow(
                "cfg-showunknown",
                showUnknown,
                "Show unknown gaps",
                "Display static analysis [GAP] entries that could not be proven offline (with optional Share)",
                () =>
                  runAction($, "config", [
                    "showUnknown",
                    showUnknown ? "off" : "on",
                  ]),
              )}
              {boolRow(
                "cfg-automap",
                s.config.autoUpdateMap,
                "Project map sync",
                "Keep .code-assist/map.jsonl (or shards) fresh on verified edits",
                () =>
                  runAction($, "config", [
                    "autoUpdateMap",
                    s.config.autoUpdateMap ? "off" : "on",
                  ]),
                [
                  <Button
                    key="shard-mode"
                    plain
                    label={`Shard: ${s.shardMode}`}
                    onPress={() => runAction($, "map-shard", [nextShard])}
                  />,
                ],
              )}
            </Box>

            {!s.hasPolicy && (
              <Box flexDirection="row" alignItems="center" gap={2}>
                <Button
                  key="policy-init"
                  variant="primary"
                  label="Create policy.json"
                  onPress={() => runAction($, "policy-init")}
                />
                <Text dimColor>
                  Seed human-owned naming, vocabulary, and ownership rules
                </Text>
              </Box>
            )}

            {enforceRow(
              "std-naming",
              s.standards.naming,
              "Google AIP naming",
              "Canonical verbs, allowed prepositions, and singular/plural alignment",
              ["off", "ask", "deny"],
              "naming",
            )}
            {enforceRow(
              "std-vocab",
              s.standards.vocabulary,
              "Project vocabulary",
              "Require approved domain nouns and block forbidden aliases",
              ["off", "ask", "deny"],
              "vocabulary",
            )}
            {enforceRow(
              "std-owner",
              s.standards.ownerReturn,
              "Repository ownership",
              "Keep each repository returning only its owned entity",
              ["off", "ask", "deny"],
              "ownerReturn",
            )}
            {enforceRow(
              "std-rawsql",
              s.standards.rawSql,
              "Raw SQL guard",
              "Block direct ORM raw SQL outside allowlisted paths",
              ["off", "ask", "deny"],
              "rawSql",
            )}
            {enforceRow(
              "std-reuse",
              s.standards.reuseHint,
              "Reuse hints",
              "Suggest extending an existing method from the project map",
              ["off", "ask"],
              "reuseHint",
            )}
            {enforceRow(
              "std-dts",
              s.standards.dtsContracts,
              ".d.ts contracts",
              "Verify implements interface methods from installed node_modules/**/*.d.ts",
              ["off", "ask", "deny"],
              "dtsContracts",
            )}
            {s.hasComposition ? (
              enforceRow(
                "std-comp",
                s.standards.composition,
                "Composition & stages",
                "Verify middleware, guard, and pipe sequence and endpoint coverage",
                ["off", "ask", "deny"],
                "composition",
              )
            ) : (
              <Box flexDirection="row" alignItems="center" gap={2}>
                <Text dimColor>Off</Text>
                <Box flexDirection="column" flexGrow={1}>
                  <Text bold>Composition &amp; stages</Text>
                  <Text dimColor wrap="truncate-end">
                    Not configured in .code-assist/policy.json yet (add stages,
                    bindings, and checks)
                  </Text>
                </Box>
              </Box>
            )}
          </Box>
        )}

        {/* 5. RULES & EXEMPTIONS VIEW */}
        {shown === "rules" &&
          header("Rules & exemptions", [
            <Button
              key="rules-done"
              plain
              label="Done"
              onPress={() => show("details")}
            />,
          ])}
        {shown === "rules" && (
          <Box flexDirection="column" gap={gap}>
            <Text bold>Pack rules ({matching.length})</Text>
            <Input
              key="filter-rule"
              placeholder="Filter by pack or rule ID"
              submitLabel="filter"
              onSubmit={query => update($, packRules, p => ({
                ...p, filter: query.trim().toLowerCase(), start: 0,
              }))}
            />
            {matching.slice(ruleState.start, ruleState.start + 4).map((row,i) => (
              <Box key={`pack-rule-${i}-${row.key}`} flexDirection="column">
                <Text bold>{row.key} · {row.active ? row.consumer || "." : "inactive"}</Text>
                {row.active && (
                  <Text>
                    Pack {row.packVersion ?? "legacy"} · installed {row.installed} · {row.evidence} ({row.evidenceVersion})
                  </Text>
                )}
                <Text>
                  Publisher {row.publisher ?? "—"} · project {row.override ?? "default"} · effective {row.effective ?? "inactive"}
                </Text>
                <Box flexDirection="row" gap={1}>
                  {(row.active ? ["ignore","accept","ask","default"] : ["default"]).map(action =>
                    <Button key={`propose-${i}-${action}`} plain label={action === "default" ? "Reset" : action}
                      onPress={() => update($, result, () =>
                        `Owner proposal for ${liveProject} · outside Claude run policy rule '${row.key}' ${action}`)} />
                  )}
                </Box>
              </Box>
            ))}
            <Box flexDirection="row" gap={2}>
              {ruleState.start > 0 && (
                <Button key="rules-prev" plain label="Previous"
                  onPress={() => update($, packRules, p => ({...p, start:Math.max(0,p.start-4)}))} />
              )}
              {ruleState.start + 4 < matching.length && (
                <Button key="rules-next" plain label="Next"
                  onPress={() => update($, packRules, p => ({...p, start:p.start+4}))} />
              )}
            </Box>
            <Text bold>Policy rules</Text>
            {(Object.keys(RULE_META) as RuleListId[]).map((id) => {
              const meta = RULE_META[id];
              const values = s.ruleLists[id];
              const mode = s.standards[meta.enforceKey];
              const preview =
                values.slice(0, 6).join(", ") +
                (values.length > 6 ? `, +${values.length - 6}` : "");
              return (
                <Box key={`rule-${id}`} flexDirection="row" alignItems="center" gap={1}>
                  <Box flexDirection="column" flexGrow={1}>
                    <Text>{meta.title}</Text>
                    <Text dimColor wrap="truncate-end">
                      {preview || "none"}
                    </Text>
                  </Box>
                  {(["ask", "deny"] as const).map((m) => (
                    <Button
                      key={`rule-enf-${id}-${m}`}
                      label={m}
                      {...(mode === m
                        ? { variant: "primary" as const }
                        : { plain: true as const, dimColor: true })}
                      onPress={() =>
                        mode === m
                          ? undefined
                          : runAction($, "enforce", [meta.enforceKey, m])
                      }
                    />
                  ))}
                  <Button
                    key={`edit-${id}`}
                    plain
                    label={editId === id ? "Close" : "Edit"}
                    onPress={() =>
                      update($, editing, () => (editId === id ? null : id))
                    }
                  />
                </Box>
              );
            })}

            {editId && (
              <Box
                flexDirection="column"
                gap={gap}
                borderStyle="round"
                paddingX={1}
              >
                <Text bold>Edit rule</Text>
                <Text>{RULE_META[editId].title}</Text>
                <Text dimColor>{RULE_META[editId].listLabel}</Text>
                {s.ruleLists[editId].map((val, i) => (
                  <Box
                    key={`ed-${editId}-${i}-${val}`}
                    flexDirection="row"
                    alignItems="center"
                    gap={1}
                  >
                    <Input
                      key={`ed-in-${editId}-${i}-${val}`}
                      value={val}
                      submitLabel="save"
                      onSubmit={(nextVal) =>
                        runAction($, "list-edit", [editId, String(i), nextVal])
                      }
                    />
                    <Button
                      key={`ed-rm-${editId}-${i}-${val}`}
                      plain
                      label="Remove"
                      onPress={() =>
                        runAction($, "list-remove", [editId, String(i)])
                      }
                    />
                  </Box>
                ))}
                <Input
                  key={`ed-add-${editId}`}
                  placeholder={RULE_META[editId].placeholder}
                  submitLabel="add"
                  onSubmit={(val) =>
                    val.trim()
                      ? runAction($, "list-add", [editId, val.trim()])
                      : undefined
                  }
                />
                <Button
                  key="ed-done"
                  variant="primary"
                  label="Done"
                  onPress={() => update($, editing, () => null)}
                />
              </Box>
            )}

            <Text bold>Exemptions &amp; aliases</Text>
            <Text dimColor>
              Paths, repositories, methods, or word aliases approved in
              .code-assist/policy.json.
            </Text>
            {EXEMPTION_ROWS.map((row) => {
              const items = s.exemptions[row.field];
              return (
                <Box key={`ex-${row.id}`} flexDirection="column">
                  <Text>{row.title}</Text>
                  {items.map((val, i) => (
                    <Box
                      key={`ex-item-${row.id}-${i}-${val}`}
                      flexDirection="row"
                      alignItems="center"
                      gap={1}
                    >
                      <Input
                        key={`ex-in-${row.id}-${i}-${val}`}
                        value={val}
                        submitLabel="save"
                        onSubmit={(nextVal) =>
                          runAction($, "list-edit", [row.id, String(i), nextVal])
                        }
                      />
                      <Button
                        key={`ex-rm-${row.id}-${i}-${val}`}
                        plain
                        label="Remove"
                        onPress={() =>
                          runAction($, "list-remove", [row.id, String(i)])
                        }
                      />
                    </Box>
                  ))}
                  <Input
                    key={`ex-add-${row.id}`}
                    placeholder={row.placeholder}
                    submitLabel="add"
                    onSubmit={(val) =>
                      val.trim()
                        ? runAction($, "list-add", [row.id, val.trim()])
                        : undefined
                    }
                  />
                </Box>
              );
            })}
          </Box>
        )}

        {last && shown !== "details" && (
          <Text dimColor wrap="truncate-end">
            {last}
          </Text>
        )}
      </Box>,
    );
  }).catch(($, e, next) => next(e));
};
