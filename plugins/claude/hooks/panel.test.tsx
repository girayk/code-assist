import { expect, test } from "claude-code/testing";
import type { PanelState } from "../types";

const BAND = {
  plugin: "code-assist",
  component: "AbovePrompt",
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 20,
    bodyColumns: 100,
    scroll: { offset: 0, bodyRows: 20 },
    view: {},
  },
} as const;

const UNINIT_STATE: PanelState = {
  project: "/p/demo",
  projectName: "demo",
  initialized: false,
  hasConfig: false,
  hasLock: false,
  hasPolicy: false,
  hasComposition: false,
  stack: [],
  packsCount: 0,
  signed: false,
  config: {
    enabled: false,
    documentation: true,
    autoSync: false,
    autoUpdateMap: false,
    autoUpdateHours: 0,
    confirmShell: false,
    showUnknown: false,
  },
  packUpdate: {
    hasUpdate: false,
    updatedPacks: [],
    newPacks: [],
    due: false,
  },
  shardMode: "auto",
  standards: {
    naming: "off",
    vocabulary: "off",
    ownerReturn: "off",
    rawSql: "off",
    reuseHint: "off",
    dtsContracts: "off",
    composition: "off",
  },
  ruleLists: { prepositions: ["By", "With"], customVerbs: [], nouns: [], forbiddenVerbs: [] },
  exemptions: { aliases: [], rawSqlAllowIn: [], repositories: [], methods: [] },
  map: { exists: false, mode: "single", files: 0, records: 0 },
  today: { guidesRead: 0, blocks: 0, lastBlockRule: "" },
  packs: [],
  projectDeps: [],
  lastAnalyze: null,
};

const READY_STATE: PanelState = {
  ...UNINIT_STATE,
  initialized: true,
  hasConfig: true,
  hasLock: true,
  hasPolicy: true,
  hasComposition: true,
  stack: ["@nestjs", "@mikro-orm", "zod"],
  packsCount: 3,
  packRelease: "v2026.12.18.3",
  signed: true,
  config: {
    enabled: true,
    documentation: true,
    autoSync: true,
    autoUpdateMap: true,
    autoUpdateHours: 0,
    confirmShell: false,
    showUnknown: false,
  },
  packUpdate: {
    hasUpdate: true,
    lockedRelease: "v2026.12.18.4",
    latestRelease: "v2026.12.18.5",
    updatedPacks: ["zod", "nest-mikro-orm"],
    newPacks: [],
    due: false,
  },
  standards: {
    naming: "ask",
    vocabulary: "ask",
    ownerReturn: "deny",
    rawSql: "deny",
    reuseHint: "ask",
    dtsContracts: "ask",
    composition: "deny",
  },
  ruleLists: {
    prepositions: ["By", "With"],
    customVerbs: ["approve"],
    nouns: ["user", "animal"],
    forbiddenVerbs: ["fetch=get"],
  },
  exemptions: {
    aliases: ["creature=animal"],
    rawSqlAllowIn: ["**/migrations/**"],
    repositories: ["ReportsRepository"],
    methods: [],
  },
  map: { exists: true, mode: "sharded", files: 2, records: 120 },
  today: { guidesRead: 2, blocks: 1, lastBlockRule: "POLICY-NAMING-001" },
  packs: [
    {
      name: "zod",
      dependency: "zod",
      version: "4.6.7",
      active: true,
      rules: 46,
      blocking: 12,
      advisory: 34,
      hasUpdate: true,
      packUrl: "https://github.com/girayk/code-assist-packs/tree/v2026.12.18.7/npm/zod/v4",
      docsUrl: "https://github.com/girayk/code-assist-packs/blob/v2026.12.18.7/npm/zod/v4/docs/README.md",
      upstreamUrl: "https://github.com/colinhacks/zod",
    },
    {
      name: "sveltekit",
      dependency: "@sveltejs/kit",
      version: "3.5.3",
      active: false,
      rules: 0,
      blocking: 0,
      advisory: 0,
      hasUpdate: false,
      packUrl: "https://github.com/girayk/code-assist-packs/tree/v2026.12.18.7/npm/@sveltejs/kit/v3",
      docsUrl: "https://github.com/girayk/code-assist-packs/blob/v2026.12.18.7/npm/@sveltejs/kit/v3/docs/README.md",
    },
  ],
  projectDeps: [
    { name: "zod", version: "4.6.7", pack: "zod", active: true },
    { name: "lodash", version: "4.17.21", active: false },
  ],
  lastAnalyze: {
    at: "2026-12-18T12:00:00.000Z",
    blocking: [
      {
        rule: "NEST-MIKRO-002",
        file: "src/billing.service.ts",
        line: 18,
        message: "Register Invoice via forFeature.",
      },
    ],
    advisory: [],
    policy: [
      {
        rule: "POLICY-NAMING-001",
        enforce: "deny",
        file: "src/users.repository.ts",
        line: 14,
        message:
          'Forbidden verb "fetch" -> use "get". Existing reusable methods in this repository: UsersRepository.getUserById (src/users.repository.ts:22), UsersRepository.listUsers (src/users.repository.ts:40), UsersRepository.updateUserStatus (src/users.repository.ts:68).',
      },
    ],
    unknown: [
      {
        rule: "UNKNOWN",
        file: "src/scripts/seed.ts",
        line: 9,
        reason: "Unverified application startup",
      },
    ],
    totals: { blocking: 1, advisory: 0, policy: 1, unknown: 1 },
    map: { mode: "sharded", files: 2, records: 120 },
  },
};

test("uninitialized bar offers 1-click Initialize, Analyze findings offer Fix and Fix all via prompt.fill without submitting", async ($, on) => {
  let current: PanelState = UNINIT_STATE;
  const runs: string[][] = [];
  const writes: { path: string; text: string }[] = [];
  const filled: { text: string; mode?: string }[] = [];
  let submitted = 0;

  on("session.start", (_, e) => ({ cwd: e.cwd }));
  on("process.hookEnv", () => ({
    value: { CLAUDE_PROJECT_DIR: "/p/demo", CLAUDE_PLUGIN_DATA: "/data" },
  }));
  on("process.run", (_, e) => {
    const argv = [...e.argv];
    runs.push(argv);
    if (argv.includes("state")) {
      return {
        value: {
          exitCode: 0,
          stdout: JSON.stringify(current),
          stderr: "",
          isStdoutTruncated: false,
          isStderrTruncated: false,
        },
      };
    }
    if (argv.includes("rule")) {
      return {value:{exitCode:0,stderr:"",isStdoutTruncated:false,isStderrTruncated:false,
        stdout:JSON.stringify({rules:[{key:"npm/demo/v1#ONE",active:true,publisher:"accept",effective:"accept"}]})}};
    }
    if (argv.includes("init")) {
      current = READY_STATE;
      return {
        value: {
          exitCode: 0,
          stdout: "code-assist · initialized (3 packs locked).",
          stderr: "",
          isStdoutTruncated: false,
          isStderrTruncated: false,
        },
      };
    }
    if (argv.includes("showUnknown") && argv.includes("on")) {
      current = {
        ...current,
        config: { ...current.config, showUnknown: true },
      };
      return {
        value: {
          exitCode: 0,
          stdout: "code-assist · config.showUnknown set to on.",
          stderr: "",
          isStdoutTruncated: false,
          isStderrTruncated: false,
        },
      };
    }
    if (argv.includes("share-gap")) {
      return {
        value: {
          exitCode: 0,
          stdout: "Nothing was sent automatically.\nhttps://github.com/girayk/code-assist-gaps/issues/new?labels=analysis-gap",
          stderr: "",
          isStdoutTruncated: false,
          isStderrTruncated: false,
        },
      };
    }
    return {
      value: {
        exitCode: 0,
        stdout: "code-assist · done.",
        stderr: "",
        isStdoutTruncated: false,
        isStderrTruncated: false,
      },
    };
  });
  on("fs.write", (_, e) => {
    writes.push({ path: String(e.path), text: String(e.text) });
    return { value: { isSet: true, version: 1 } };
  });
  on("prompt.fill", (_, e) => {
    filled.push({ text: String(e.text), mode: e.mode });
    return { isFilled: true };
  });
  on("prompt.submit", (_, e, next) => {
    submitted++;
    return next(e);
  });

  await $.session.start({ cwd: "/p/demo", surface: "desktop", isInteractive: true });

  // 1. Uninitialized compact bar -> click Initialize
  const ui = await $.ui.mount({ ...BAND, surface: "desktop" });
  expect(await ui.find({ type: "Text", text: /Not initialized/ })).toBeTruthy();
  await ui.press({ key: "init" });
  expect(writes.at(-1)?.path).toBe("/data/grant.json");
  expect(JSON.parse(writes.at(-1)?.text ?? "{}").action).toBe("init");
  expect(await ui.find({ type: "Text", text: /3 packs/ })).toBeTruthy();

  // 1b. Update packs button appears on compact bar when packs have signed updates
  expect(await ui.find({ key: "update-packs" })).toBeTruthy();
  await ui.press({ key: "update-packs" });
  expect(runs.some((a) => a.includes("update-packs"))).toBe(true);

  // 2. Open Details -> open Packs view (Active / Project deps / Catalog + inline Links)
  await ui.press({ key: "details" });
  expect(await ui.find({ type: "Text", text: /findings/ })).toBeTruthy();
  await ui.press({ key: "open-packs-tile" });
  expect(await ui.find({ type: "Text", text: /46 rules/ })).toBeTruthy();
  await ui.press({ key: "pk-info-0" });
  const packLinks = await ui.findAll({ type: "Link" });
  expect(
    packLinks.some((l) =>
      String(l.props?.href ?? "").includes("github.com/colinhacks/zod"),
    ),
  ).toBe(true);
  await ui.press({ key: "pfilter-deps" });
  expect(await ui.find({ type: "Text", text: /lodash/ })).toBeTruthy();
  await ui.press({ key: "pfilter-catalog" });
  expect(await ui.find({ type: "Text", text: /sveltekit/ })).toBeTruthy();
  await ui.press({ key: "packs-done" });

  // 2b. Open Analyze -> click Fix and Fix all
  await ui.press({ key: "open-analyze-tile" });
  expect(await ui.find({ type: "Text", text: /NEST-MIKRO-002/ })).toBeTruthy();

  await ui.press({ key: "fix-0" });
  expect(filled.length).toBe(1);
  expect(filled[0]?.text).toMatch(/^Fix NEST-MIKRO-002 in src\/billing\.service\.ts:18/);
  expect(filled[0]?.mode).toBe("replace");
  expect(submitted).toBe(0);

  await ui.press({ key: "fix-1" });
  expect(filled.length).toBe(2);
  expect(filled[1]?.text).toContain("UsersRepository.updateUserStatus (src/users.repository.ts:68).");
  expect(submitted).toBe(0);

  await ui.press({ key: "fix-all" });
  expect(filled.length).toBe(3);
  expect(filled[2]?.text).toContain("1. [NEST-MIKRO-002]");
  expect(filled[2]?.text).toContain("2. [POLICY-NAMING-001]");
  expect(filled[2]?.text).not.toContain("Unverified application startup");
  expect(submitted).toBe(0);

  // Unknown tab is hidden by default when showUnknown is false
  const defaultButtons = await ui.findAll({ type: "Button" });
  expect(defaultButtons.some((b) => String(b.props?.label ?? "").startsWith("Unknown"))).toBe(false);

  // Enable showUnknown in Settings -> Unknown tab shows [GAP] with Share (not Fix)
  await ui.press({ key: "back-details" });
  await ui.press({ key: "settings" });
  await ui.press({ key: "cfg-showunknown" });
  await ui.press({ key: "done" });
  await ui.press({ key: "open-analyze-tile" });
  await ui.press({ key: "filter-unknown" });
  expect(await ui.find({ type: "Text", text: /Unverified application startup/ })).toBeTruthy();
  const buttons = await ui.findAll({ type: "Button" });
  expect(buttons.some((b) => b.props?.label === "Fix" || b.props?.label === "Fix all")).toBe(false);
  expect(buttons.some((b) => b.props?.label === "Share")).toBe(true);
  await ui.press({ key: "share-0" });
  expect(filled.at(-1)?.text).toContain("github.com/girayk/code-assist-gaps/issues/new");
  expect(submitted).toBe(0);

  // 3. Settings & Rules + inline Edit rule
  await ui.press({ key: "back-details" });
  await ui.press({ key: "settings" });
  await ui.press({ key: "cfg-docs" });
  expect(
    runs.some(
      (a) =>
        a.includes("config") && a.includes("documentation") && a.includes("off"),
    ),
  ).toBe(true);
  await ui.press({ key: "cfg-autoupdate" });
  expect(
    runs.some(
      (a) =>
        a.includes("config") && a.includes("autoUpdateHours") && a.includes("3"),
    ),
  ).toBe(true);
  await ui.press({ key: "check-updates" });
  expect(runs.some((a) => a.includes("check-updates"))).toBe(true);

  // Rules is now directly accessible from Details header (not inside Settings)
  await ui.press({ key: "done" });
  await ui.press({ key: "rules" });
  const grantCount = writes.length;
  const runCount = runs.length;
  await ui.press({key:"propose-0-ask"});
  expect(await ui.find({type:"Text",text:/policy rule 'npm\/demo\/v1#ONE' ask/})).toBeTruthy();
  expect(writes.length).toBe(grantCount);
  expect(runs.length).toBe(runCount);
  await ui.press({ key: "edit-nouns" });
  await ui.input({ key: "ed-add-nouns", text: "order", kind: "submit" });
  expect(
    runs.some(
      (a) => a.includes("list-add") && a.includes("nouns") && a.includes("order"),
    ),
  ).toBe(true);

  await ui.unmount();

  // 4. Terminal surface renders cleanly too
  const termUi = await $.ui.mount({ ...BAND, surface: "terminal" });
  expect(await termUi.find({ type: "Text", text: /code-assist/ })).toBeTruthy();
  await termUi.unmount();
});
