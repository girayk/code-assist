const { test } = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { hash } = require("../.build/model");
const { parsePack } = require("../.build/pack");
const {
  TOPIC_SPLIT_THRESHOLD,
  renderGuide,
  renderTopicGuides,
} = require("../.build/guide");
const { syncPacks } = require("../.build/registry");

function makeTemp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "assist-bp-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function runCli(args, cwd, env, stdin) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [path.resolve("plugins/claude/dist/cli.cjs"), ...args],
      { cwd, env, stdio: ["pipe", "pipe", "pipe"] },
    );
    let stdout = "",
      stderr = "";
    child.stdout.on("data", (c) => (stdout += c));
    child.stderr.on("data", (c) => (stderr += c));
    child.on("error", reject);
    child.on("close", (status) => resolve({ status, stdout, stderr }));
    if (stdin !== undefined) child.stdin.write(stdin);
    child.stdin.end();
  });
}

function basePack(extra = {}) {
  return {
    format: 1,
    type: "library",
    name: "acme-sdk",
    dependency: "acme-sdk",
    version: "1.0.0",
    requires: {},
    ...extra,
  };
}

function bp(index, overrides = {}) {
  const num = String(index).padStart(3, "0");
  return {
    id: `ACME-BP-${num}`,
    title: `Follow practice ${num}`,
    guidance: `Use the official contract for case ${num}.`,
    source: `https://docs.example.com/guide/${num}`,
    ...overrides,
  };
}

test("parsePack accepts bestPractices-only pack and validates fields strictly", () => {
  const valid = parsePack(
    basePack({
      bestPractices: [
        bp(1, {
          topic: "core",
          when: "Initializing the client",
          avoid: "Unpinned API version",
          prefer: "Explicit apiVersion option",
          sources: ["https://docs.example.com/ref/init"],
        }),
      ],
    }),
  );
  assert.equal(valid.bestPractices.length, 1);
  assert.equal(valid.bestPractices[0].topic, "core");

  // Rejects empty bestPractices array
  assert.throws(() => parsePack(basePack({ bestPractices: [] })));

  // Rejects lowercase id
  assert.throws(() =>
    parsePack(basePack({ bestPractices: [bp(1, { id: "acme-bp-1" })] })),
  );

  // Rejects non-https source
  assert.throws(() =>
    parsePack(
      basePack({
        bestPractices: [bp(1, { source: "http://docs.example.com/insecure" })],
      }),
    ),
  );

  // Rejects exampleLang without example
  assert.throws(() =>
    parsePack(basePack({ bestPractices: [bp(1, { exampleLang: "sql" })] })),
  );

  // Rejects invalid severity
  assert.throws(() =>
    parsePack(basePack({ bestPractices: [bp(1, { severity: "high" })] })),
  );

  // Rejects duplicate bestPractice IDs
  assert.throws(
    () =>
      parsePack(basePack({ bestPractices: [bp(1), bp(1, { title: "Dup" })] })),
    /Duplicate best practice/,
  );

  // Rejects duplicate URL in sources or duplicating source
  assert.throws(
    () =>
      parsePack(
        basePack({
          bestPractices: [
            bp(1, { sources: ["https://docs.example.com/guide/001"] }),
          ],
        }),
      ),
    /Duplicate best practice source/,
  );

  // Rejects collision with deterministic rule ID
  assert.throws(
    () =>
      parsePack(
        basePack({
          evidence: ["https://docs.example.com/spec"],
          manifest: {
            declarations: [
              {
                feature: "node-engine",
                field: "engines.node",
                compatibility: {
                  range: ">=20.0.0",
                  rule: {
                    id: "ACME-001",
                    source: "https://docs.example.com/node",
                    fix: "Use Node 20+",
                  },
                },
              },
            ],
          },
          bestPractices: [bp(1, { id: "ACME-001" })],
        }),
      ),
    /collides with rule/,
  );
});

test("renderGuide keeps packs without bestPractices clean and renders small packs inline", () => {
  const withoutBp = parsePack(
    basePack({
      evidence: ["https://docs.example.com/spec"],
      manifest: {
        declarations: [
          {
            feature: "node-engine",
            field: "engines.node",
            compatibility: {
              range: ">=20.0.0",
              rule: {
                id: "ACME-001",
                source: "https://docs.example.com/node",
                fix: "Use Node 20+",
              },
            },
          },
        ],
      },
    }),
  );
  assert.ok(!renderGuide(withoutBp).includes("## Best practices"));
  assert.deepEqual(renderTopicGuides(withoutBp), {});

  const small = parsePack(
    basePack({
      bestPractices: [
        bp(1, {
          topic: "core",
          appliesTo: "PostgreSQL",
          severity: "must",
          avoid: "Bad A",
          prefer: "Good A",
          checklist: ["Persist customer_id", "Verify raw body"],
          example: "CREATE TABLE subs (id TEXT PRIMARY KEY);",
          exampleLang: "sql",
        }),
        bp(2, {
          topic: "payments",
          when: "Charging",
          example: "const x = 1;",
        }),
        bp(3, { topic: "webhooks" }),
      ],
    }),
  );
  const guide = renderGuide(small);
  assert.ok(guide.includes("## Best practices"));
  assert.ok(guide.includes("### ACME-BP-001 — Follow practice 001"));
  assert.ok(guide.includes("- **Applies to:** PostgreSQL"));
  assert.ok(guide.includes("- **Severity:** must"));
  assert.ok(guide.includes("### Topic: payments"));
  assert.ok(guide.includes("#### ACME-BP-002 — Follow practice 002"));
  assert.ok(guide.includes("- **When:** Charging"));
  assert.ok(guide.includes("- **Avoid:** Bad A"));
  assert.ok(guide.includes("- **Prefer:** Good A"));
  assert.ok(guide.includes("- **Checklist:**\n  - Persist customer_id\n  - Verify raw body"));
  assert.ok(guide.includes("```sql\nCREATE TABLE subs (id TEXT PRIMARY KEY);\n```"));
  assert.ok(guide.includes("```ts\nconst x = 1;\n```"));
  assert.deepEqual(renderTopicGuides(small), {});
});

test("renderGuide + renderTopicGuides splits large multi-topic packs and keeps core inline", () => {
  const items = [
    bp(1, { topic: "core", title: "Verify signatures raw" }),
    bp(2, { title: "Pin API version" }), // untopicked -> core
    ...Array.from({ length: 6 }, (_, i) =>
      bp(10 + i, { topic: "currencies", when: `Currency case ${i}` }),
    ),
    ...Array.from({ length: 6 }, (_, i) =>
      bp(20 + i, { topic: "subscriptions", avoid: `Sub bad ${i}` }),
    ),
  ];
  assert.ok(items.length > TOPIC_SPLIT_THRESHOLD);
  const pack = parsePack(basePack({ bestPractices: items }));
  const main = renderGuide(pack);
  const topics = renderTopicGuides(pack);

  assert.deepEqual(Object.keys(topics), ["currencies", "subscriptions"]);
  // Core items appear in full inside main guide
  assert.ok(main.includes("### Core practices"));
  assert.ok(main.includes("#### ACME-BP-001 — Verify signatures raw"));
  assert.ok(main.includes("#### ACME-BP-002 — Pin API version"));
  // Non-core topics appear as compact index pointing to topic files
  assert.ok(main.includes("### Topic guides"));
  assert.ok(main.includes("#### currencies (`acme-sdk/currencies.md`)"));
  assert.ok(main.includes("- **ACME-BP-010**: Follow practice 010"));
  assert.ok(!main.includes("Currency case 0")); // details live in topic file
  // Topic guides contain full details
  assert.ok(topics.currencies.includes("# acme-sdk 1.0.0 — currencies"));
  assert.ok(topics.currencies.includes("## ACME-BP-010 — Follow practice 010"));
  assert.ok(topics.currencies.includes("- **When:** Currency case 0"));
  assert.ok(topics.subscriptions.includes("- **Avoid:** Sub bad 0"));

  // Large single-topic pack stays inline (no pointless 1-file split)
  const singleTopic = parsePack(
    basePack({
      bestPractices: Array.from({ length: 15 }, (_, i) =>
        bp(1 + i, { topic: "payments" }),
      ),
    }),
  );
  assert.deepEqual(renderTopicGuides(singleTopic), {});
  assert.ok(renderGuide(singleTopic).includes("### Topic: payments"));
});

test("syncPacks writes topic guides and PreToolUse enforces Read receipt for bestPractices packs", async (t) => {
  const tmp = makeTemp(t);
  const cacheDir = path.join(tmp, "cache");
  const projectDir = path.join(tmp, "app");
  const stateDir = path.join(tmp, "plugin-data");
  fs.mkdirSync(path.join(projectDir, "src"), { recursive: true });
  fs.mkdirSync(path.join(projectDir, "node_modules/acme-sdk"), {
    recursive: true,
  });
  fs.writeFileSync(
    path.join(projectDir, "package.json"),
    JSON.stringify({
      name: "demo",
      dependencies: { "acme-sdk": "^1.0.0" },
    }),
  );
  fs.writeFileSync(
    path.join(projectDir, "package-lock.json"),
    JSON.stringify({
      packages: { "node_modules/acme-sdk": { version: "1.0.0" } },
    }),
  );
  const unrelatedFile = path.join(projectDir, "src/math.ts");
  fs.writeFileSync(unrelatedFile, "export const x = 1;\n");
  const sdkFile = path.join(projectDir, "src/billing.ts");
  fs.writeFileSync(sdkFile, "export const y = 1;\n");

  const packObj = basePack({
    bestPractices: [
      bp(1, { topic: "core" }),
      ...Array.from({ length: 7 }, (_, i) => bp(10 + i, { topic: "catalog" })),
      ...Array.from({ length: 7 }, (_, i) => bp(20 + i, { topic: "webhooks" })),
    ],
  });
  const packText = JSON.stringify(packObj, null, 2) + "\n";
  const packRel = "npm/acme-sdk/v1/pack.json";
  const indexObj = {
    indexFormat: 1,
    packFormat: 1,
    minEngineVersion: "0.1.0",
    release: "v2026.12.18-bp",
    commit: "b".repeat(40),
    packs: [
      {
        name: "acme-sdk",
        ecosystem: "npm",
        dependency: "acme-sdk",
        line: "v1",
        version: "1.0.0",
        releases: [],
        requires: {},
        pathExtensions: [],
        documents: [],
        path: "npm/acme-sdk/v1",
        files: { [packRel]: hash(packText) },
      },
    ],
  };
  const indexText = JSON.stringify(indexObj, null, 2) + "\n";
  const indexSha = hash(indexText);

  const server = http.createServer((req, res) => {
    const key = (req.url || "/").replace(/^\/+/, "");
    if (key === "index.json") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(indexText);
    } else if (key === packRel) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(packText);
    } else {
      res.writeHead(404);
      res.end("not found");
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  const synced = await syncPacks({
    root: projectDir,
    baseUrl,
    release: "v2026.12.18-bp",
    indexSha256: indexSha,
    cacheDir,
  });
  assert.deepEqual(synced.downloaded, ["acme-sdk"]);

  const guidesDir = path.join(synced.cacheDir, "guides");
  const mainGuide = path.join(guidesDir, "acme-sdk.md");
  const catalogGuide = path.join(guidesDir, "acme-sdk", "catalog.md");
  const webhooksGuide = path.join(guidesDir, "acme-sdk", "webhooks.md");
  assert.ok(fs.existsSync(mainGuide));
  assert.ok(fs.existsSync(catalogGuide));
  assert.ok(fs.existsSync(webhooksGuide));
  assert.ok(
    fs.readFileSync(catalogGuide, "utf8").includes("## ACME-BP-010"),
  );

  // Configure project with documentation: true and verify import-scoped PreToolUse Read gating
  fs.mkdirSync(path.join(projectDir, ".code-assist"), { recursive: true });
  fs.writeFileSync(
    path.join(projectDir, ".code-assist/config.json"),
    JSON.stringify({
      enabled: true,
      documentation: true,
      registry: {
        url: baseUrl,
        release: "v2026.12.18-bp",
        indexSha256: indexSha,
      },
    }),
  );
  const env = {
    ...process.env,
    CODE_ASSIST_PACK_CACHE: cacheDir,
    CLAUDE_PLUGIN_DATA: stateDir,
  };
  // Editing an unrelated file (no acme-sdk import) does NOT force reading acme-sdk.md
  const unrelatedEdit = JSON.stringify({
    session_id: "bp-sess-1",
    cwd: projectDir,
    hook_event_name: "PreToolUse",
    tool_name: "Edit",
    tool_input: {
      file_path: unrelatedFile,
      old_string: "export const x = 1;",
      new_string: "export const x = 2;",
    },
  });
  const unrelatedRes = await runCli(["hook"], projectDir, env, unrelatedEdit);
  assert.equal(unrelatedRes.status, 0, unrelatedRes.stderr);
  assert.equal(unrelatedRes.stdout.trim(), "");

  // Editing a file that introduces an import of acme-sdk DOES enforce Read receipt
  const preEvent = JSON.stringify({
    session_id: "bp-sess-1",
    cwd: projectDir,
    hook_event_name: "PreToolUse",
    tool_name: "Edit",
    tool_input: {
      file_path: sdkFile,
      old_string: "export const y = 1;",
      new_string: 'import { charge } from "acme-sdk";\nexport const y = charge;\n',
    },
  });
  const denied = await runCli(["hook"], projectDir, env, preEvent);
  assert.equal(denied.status, 0, denied.stderr);
  const deniedJson = JSON.parse(denied.stdout);
  assert.equal(deniedJson.hookSpecificOutput.permissionDecision, "deny");
  assert.ok(
    deniedJson.hookSpecificOutput.permissionDecisionReason.includes(mainGuide),
  );

  // Record Read receipt via PostToolUse
  const guideContent = fs.readFileSync(mainGuide, "utf8");
  const readEvent = JSON.stringify({
    session_id: "bp-sess-1",
    cwd: projectDir,
    hook_event_name: "PostToolUse",
    tool_name: "Read",
    tool_input: { file_path: mainGuide },
    tool_response: { file: { content: guideContent } },
  });
  const readRes = await runCli(["hook"], projectDir, env, readEvent);
  assert.equal(readRes.status, 0, readRes.stderr);

  // Now PreToolUse allows the edit
  const allowed = await runCli(["hook"], projectDir, env, preEvent);
  assert.equal(allowed.status, 0, allowed.stderr);
  assert.equal(allowed.stdout.trim(), "");
});
