"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const ts = require("typescript");

const {
  appendPanelEvent,
  buildAnalyzeSnapshot,
  buildShareGapReport,
  consumePanelGrant,
  grantFilePath,
  readPanelState,
  writePanelGrant,
} = require("../.build/panel");
const { readPolicy, writePolicy, parsePolicy } = require("../.build/policy");

const CLI = path.resolve(__dirname, "..", "plugins", "claude", "dist", "cli.cjs");
const PANEL_TSX = path.resolve(
  __dirname,
  "..",
  "plugins",
  "claude",
  "hooks",
  "panel.tsx",
);

function mkdtemp(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function writeFiles(root, files) {
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(root, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, "utf8");
  }
}

function runCli(cwd, args, env = {}) {
  try {
    const stdout = execFileSync(process.execPath, [CLI, ...args], {
      cwd,
      encoding: "utf8",
      env: { ...process.env, ...env },
      stdio: ["pipe", "pipe", "pipe"],
    });
    return { status: 0, stdout, stderr: "" };
  } catch (err) {
    return {
      status: err.status ?? 1,
      stdout: err.stdout ?? "",
      stderr: err.stderr ?? "",
    };
  }
}

test("panel state on uninitialized project reports initialized=false and writes nothing", () => {
  const dir = mkdtemp("code-assist-panel-uninit-");
  const data = mkdtemp("code-assist-panel-data-");
  try {
    writeFiles(dir, {
      "package.json": JSON.stringify({ name: "fresh-app", version: "1.0.0" }),
    });
    const res = runCli(dir, ["panel", "state", data]);
    assert.equal(res.status, 0, res.stderr);
    const s = JSON.parse(res.stdout);
    assert.equal(s.initialized, false);
    assert.equal(s.hasConfig, false);
    assert.equal(s.hasLock, false);
    assert.equal(s.hasPolicy, false);
    assert.equal(s.lastAnalyze, null);
    assert.deepEqual(s.today, { guidesRead: 0, blocks: 0, lastBlockRule: "" });
    assert.equal(fs.existsSync(path.join(dir, ".code-assist")), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(data, { recursive: true, force: true });
  }
});

test("panel run enforces single-use human grant (missing, wrong action, expired, replay)", () => {
  const dir = mkdtemp("code-assist-panel-grant-");
  const data = mkdtemp("code-assist-panel-gdata-");
  try {
    writeFiles(dir, {
      "package.json": JSON.stringify({ name: "g-app", version: "1.0.0" }),
      ".code-assist/config.json": JSON.stringify({
        enabled: true,
        documentation: true,
      }),
    });

    // 1. Missing grant -> refused, config unchanged
    const r1 = runCli(dir, ["panel", "run", data, "config", "documentation", "off"]);
    assert.equal(r1.status, 1);
    assert.match(r1.stdout, /refused/);
    assert.equal(readPanelState(dir, data).config.documentation, true);

    // 2. Wrong action grant -> refused and grant consumed/deleted
    writePanelGrant(data, "enforce");
    const r2 = runCli(dir, ["panel", "run", data, "config", "documentation", "off"]);
    assert.equal(r2.status, 1);
    assert.equal(fs.existsSync(grantFilePath(data)), false);
    assert.equal(readPanelState(dir, data).config.documentation, true);

    // 3. Expired grant -> refused
    fs.writeFileSync(
      grantFilePath(data),
      JSON.stringify({ action: "config", at: Date.now() - 300_000 }),
    );
    assert.equal(consumePanelGrant(data, "config"), false);
    assert.equal(fs.existsSync(grantFilePath(data)), false);

    // 4. Valid grant -> succeeds once, replay fails
    writePanelGrant(data, "config");
    const r3 = runCli(dir, ["panel", "run", data, "config", "documentation", "off"]);
    assert.equal(r3.status, 0, r3.stdout + r3.stderr);
    assert.equal(readPanelState(dir, data).config.documentation, false);
    assert.equal(fs.existsSync(grantFilePath(data)), false);

    const r4 = runCli(dir, ["panel", "run", data, "config", "documentation", "on"]);
    assert.equal(r4.status, 1);
    assert.equal(readPanelState(dir, data).config.documentation, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(data, { recursive: true, force: true });
  }
});

test("panel mutations update config, shard mode, policy standards, rule lists, exemptions, and guard unconfigured composition", () => {
  const dir = mkdtemp("code-assist-panel-mut-");
  const data = mkdtemp("code-assist-panel-mdata-");
  const click = (...args) => {
    writePanelGrant(data, args[0]);
    return runCli(dir, ["panel", "run", data, ...args]);
  };
  try {
    writeFiles(dir, {
      "package.json": JSON.stringify({ name: "mut-app", version: "1.0.0" }),
      ".code-assist/config.json": JSON.stringify({
        enabled: true,
        documentation: true,
        budget: 2000000,
      }),
    });

    // Config toggles preserve unrelated fields (budget)
    assert.equal(click("config", "autoSync", "on").status, 0);
    assert.equal(click("config", "autoUpdateHours", "3").status, 0);
    assert.equal(click("config", "autoUpdateMap", "on").status, 0);
    const rawCfg = JSON.parse(
      fs.readFileSync(path.join(dir, ".code-assist/config.json"), "utf8"),
    );
    assert.equal(rawCfg.budget, 2000000);
    assert.equal(rawCfg.registry.autoSync, true);
    assert.equal(rawCfg.registry.autoUpdateHours, 3);
    assert.equal(rawCfg.autoUpdateMap, true);
    assert.equal(readPanelState(dir, data).config.autoUpdateHours, 3);
    assert.equal(click("config", "autoUpdateHours", "0").status, 0);
    assert.equal(readPanelState(dir, data).config.autoUpdateHours, 0);

    // Policy init & shard mode
    assert.equal(click("policy-init").status, 0);
    assert.equal(click("map-shard", "sharded").status, 0);
    assert.equal(readPanelState(dir, data).shardMode, "sharded");
    assert.equal(click("map-shard", "single").status, 0);
    assert.equal(readPanelState(dir, data).shardMode, "single");
    assert.equal(click("map-shard", "auto").status, 0);
    assert.equal(readPanelState(dir, data).shardMode, "auto");

    // Enforce toggles
    assert.equal(click("enforce", "naming", "deny").status, 0);
    assert.equal(click("enforce", "vocabulary", "ask").status, 0);
    assert.equal(click("enforce", "rawSql", "deny").status, 0);
    assert.equal(click("enforce", "reuseHint", "ask").status, 0);
    assert.equal(click("enforce", "dtsContracts", "deny").status, 0);

    // Unconfigured composition cannot be toggled blindly
    const compFail = click("enforce", "composition", "deny");
    assert.equal(compFail.status, 1);
    assert.match(compFail.stdout, /not configured/i);

    // Once composition is configured in policy.json, toggle works
    const pol = readPolicy(dir);
    writePolicy(
      dir,
      parsePolicy({
        ...pol,
        composition: {
          enforce: "off",
          stages: [{ tag: "auth", names: ["requireAuth"] }],
          bindings: [
            {
              kind: "callSequence",
              endpointMethods: [{ name: "get", pathArg: 0 }],
            },
          ],
          checks: [{ kind: "coverage", id: "AUTH-001", required: ["auth"] }],
        },
      }),
    );
    assert.equal(readPanelState(dir, data).hasComposition, true);
    assert.equal(click("enforce", "composition", "deny").status, 0);
    assert.equal(readPanelState(dir, data).standards.composition, "deny");

    // List add / edit / remove across nouns, prepositions, forbiddenVerbs, aliases, allowIn, repos, methods
    assert.equal(click("list-add", "nouns", "animal").status, 0);
    assert.equal(click("list-add", "customVerbs", "approve").status, 0);
    assert.equal(click("list-add", "aliases", "creature=animal").status, 0);
    assert.equal(click("list-add", "rawSqlAllowIn", "**/migrations/**").status, 0);
    assert.equal(click("list-add", "exemptRepos", "ReportsRepository").status, 0);
    assert.equal(click("list-add", "exemptMethods", "legacyExport").status, 0);

    let s = readPanelState(dir, data);
    assert.ok(s.ruleLists.nouns.includes("animal"));
    assert.ok(s.ruleLists.customVerbs.includes("approve"));
    assert.ok(s.exemptions.aliases.includes("creature=animal"));
    assert.ok(s.exemptions.rawSqlAllowIn.includes("**/migrations/**"));
    assert.ok(s.exemptions.repositories.includes("ReportsRepository"));
    assert.ok(s.exemptions.methods.includes("legacyExport"));

    // Edit & remove
    const nounIdx = s.ruleLists.nouns.indexOf("animal");
    assert.equal(click("list-edit", "nouns", String(nounIdx), "pet").status, 0);
    s = readPanelState(dir, data);
    assert.ok(s.ruleLists.nouns.includes("pet"));
    assert.ok(!s.ruleLists.nouns.includes("animal"));

    const petIdx = s.ruleLists.nouns.indexOf("pet");
    assert.equal(click("list-remove", "nouns", String(petIdx)).status, 0);
    assert.ok(!readPanelState(dir, data).ruleLists.nouns.includes("pet"));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(data, { recursive: true, force: true });
  }
});

test("panel analyze runs checks, updates map, caches last-analyze.json, and daily events scope to today + project", () => {
  const dir = mkdtemp("code-assist-panel-analyze-");
  const data = mkdtemp("code-assist-panel-adata-");
  try {
    writeFiles(dir, {
      "package.json": JSON.stringify({ name: "ana-app", version: "1.0.0" }),
      "src/user.entity.ts": "export class User { id!: string; }\n",
      "src/users.repository.ts": [
        'import { User } from "./user.entity";',
        "export class UsersRepository {",
        "  fetchUser(id: string): User | null { return null; }",
        "}",
      ].join("\n"),
      ".code-assist/config.json": JSON.stringify({ enabled: true }),
      ".code-assist/policy.json": JSON.stringify({
        version: 1,
        standards: { naming: "deny", vocabulary: "ask" },
        vocabulary: { nouns: ["user"] },
        scope: { naming: ["repository"], vocabulary: ["repository"] },
      }),
    });

    // Log today's events + stale/other-project noise
    appendPanelEvent(data, dir, { type: "guide-read", pack: "demo" });
    appendPanelEvent(data, dir, { type: "block", rule: "POLICY-NAMING-001" });
    appendPanelEvent(data, path.join(dir, "..", "other-proj"), {
      type: "block",
      rule: "OTHER-001",
    });
    fs.appendFileSync(
      path.join(data, "events.jsonl"),
      JSON.stringify({
        at: "2000-01-01T00:00:00.000Z",
        project: path.resolve(dir),
        type: "block",
        rule: "OLD-001",
      }) + "\n",
    );

    // Run analyze via panel with grant
    writePanelGrant(data, "analyze");
    const res = runCli(dir, ["panel", "run", data, "analyze"]);
    assert.equal(res.status, 0, res.stdout + res.stderr);
    assert.match(res.stdout, /map updated/);

    const s = readPanelState(dir, data);
    assert.equal(s.today.guidesRead, 1);
    assert.equal(s.today.blocks, 1);
    assert.equal(s.today.lastBlockRule, "POLICY-NAMING-001");
    assert.equal(s.map.exists, true);
    assert.ok(s.map.records >= 3);
    assert.ok(s.lastAnalyze !== null);
    assert.ok(s.lastAnalyze.totals.policy >= 1);
    assert.ok(
      s.lastAnalyze.policy.some((f) => f.rule === "POLICY-NAMING-001"),
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(data, { recursive: true, force: true });
  }
});

test("buildAnalyzeSnapshot preserves full finding messages past 240 chars", () => {
  const longMsg =
    "Direct raw SQL call em.execute() is disallowed by .code-assist/policy.json. " +
    "Existing methods to reuse: DocumentTypeRepository.listDocumentTypes (api/src/catalog/document-type.repository.ts:24), " +
    "DocumentTypeRepository.getDocumentTypeByCode (api/src/catalog/document-type.repository.ts:48), " +
    "DocumentTypeRepository.updateDocumentType (api/src/catalog/document-type.repository.ts:72).";
  assert.ok(longMsg.length > 260);
  const snap = buildAnalyzeSnapshot({
    findings: [],
    policyFindings: [
      {
        rule: "POLICY-RAW-SQL-001",
        file: "api/src/catalog/document-type.service.ts",
        line: 19,
        message: longMsg,
        enforce: "ask",
      },
    ],
    unknown: [],
    map: { mode: "single", files: 1, records: 10 },
  });
  assert.equal(snap.policy[0].message, longMsg);
});

test("buildShareGapReport extracts only one sanitized line, anonymizes path, and refuses .env", () => {
  const dir = mkdtemp("code-assist-share-");
  try {
    writeFiles(dir, {
      "api/scripts/secret-feature/run.ts": [
        "const a = 1;",
        'const app = await Factory.create(App, { url: "postgres://u:pw@host/db", tag: "ok" });',
        "const b = 2;",
      ].join("\n"),
      ".env.local": "SECRET_KEY=super-secret-value\n",
    });
    const report = buildShareGapReport(dir, {
      rule: "UNKNOWN",
      file: "api/scripts/secret-feature/run.ts",
      line: 2,
      reason: "Unknown application entry",
    });
    assert.ok(report.includes("https://github.com/girayk/code-assist-gaps/issues/new?"));
    assert.ok(report.includes("scripts/<file>.ts"));
    assert.ok(!report.includes("secret-feature"));
    assert.ok(!report.includes("postgres://"));
    assert.ok(report.includes("<redacted>"));
    assert.ok(report.includes('"ok"'));
    assert.ok(!report.includes("const a = 1"));
    assert.ok(!report.includes("const b = 2"));

    const envReport = buildShareGapReport(dir, {
      rule: "UNKNOWN",
      file: ".env.local",
      line: 1,
      reason: "test",
    });
    assert.ok(!envReport.includes("super-secret-value"));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("plugins/claude/hooks/panel.tsx parses cleanly as valid TSX and archive.cjs packages it", () => {
  const src = fs.readFileSync(PANEL_TSX, "utf8");
  const sf = ts.createSourceFile(
    "panel.tsx",
    src,
    ts.ScriptTarget.ESNext,
    true,
    ts.ScriptKind.TSX,
  );
  assert.equal(sf.parseDiagnostics?.length ?? 0, 0);
  assert.match(src, /component:\s*"AbovePrompt"/);
  assert.match(src, /grant\.json/);
  assert.match(src, /"Initialize"/);
  assert.match(src, /"↻"/);

  const archiveSrc = fs.readFileSync(
    path.resolve(__dirname, "..", "scripts", "archive.cjs"),
    "utf8",
  );
  assert.match(archiveSrc, /"hooks\/panel\.tsx"/);
  assert.match(archiveSrc, /"commands\/analyze\.md"/);
  assert.match(archiveSrc, /"commands\/policy\.md"/);
});

test("even matching caller-created grants cannot change rule choices", (t) => {
  const project = fs.realpathSync(mkdtemp("assist-project-"));
  const data = mkdtemp("assist-data-");
  t.after(() => {
    fs.rmSync(project, { recursive: true, force: true });
    fs.rmSync(data, { recursive: true, force: true });
  });
  const key = "npm/@scope/example/v1#RULE-01";
  const run = (action) =>
    runCli(project, ["panel", "run", data, "rule", key, action], {
      CLAUDE_PLUGIN_DATA: data,
    });
  const grant = (action, root = project, id = key) =>
    writePanelGrant(data, JSON.stringify(["rule", root, id, action]));
  grant("ask", data);
  assert.equal(run("ask").status, 1);
  grant("ask", project, key + "2");
  assert.equal(run("ask").status, 1);
  grant("ask");
  assert.equal(run("ignore").status, 1);
  assert.equal(run("ask").status, 1);
  for (const action of ["ask", "ignore", "accept", "default"]) {
    grant(action);
    assert.equal(run(action).status, 1);
    assert.equal(fs.existsSync(path.join(project,".code-assist/rule-policy.json")),false);
  }
});
