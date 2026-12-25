const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { parsePack } = require("../.build/pack");
const { rawSqlBlindSpot } = require("../.build/engine");
const { emptyPolicy, parsePolicy } = require("../.build/policy");
const { countFiles } = require("../.build/workspace");

const cli = path.resolve(__dirname, "../plugins/claude/dist/cli.cjs");
const pack = parsePack({
  format: 1,
  type: "orm",
  name: "demo-orm",
  dependency: "demo-orm",
  version: "1.0.0",
  requires: {},
  evidence: ["https://example.com/orm"],
  selectors: [{ feature: "client", kind: "new", from: "demo-orm", names: ["Client"] }],
  rawSql: [{ from: "demo-orm", receivers: ["Client"], methods: ["run"] }],
});
const manifest = (...names) => ({
  "package.json": JSON.stringify({
    dependencies: Object.fromEntries(names.map((name) => [name, "1.0.0"])),
  }),
});
const guard = (rawSql) => parsePolicy({ version: 1, rawSql });

test("the raw SQL guard says when it knows no SQL call of the project", () => {
  const deny = guard({ enforce: "deny" });
  assert.match(rawSqlBlindSpot(manifest("other-orm"), [pack], deny), /"deny" but checks nothing/);
  assert.match(rawSqlBlindSpot(manifest("demo-orm"), [], deny), /POLICY-RAW-SQL-001/);
  // A described package in any workspace package, named calls or a guard that is off.
  assert.equal(rawSqlBlindSpot(manifest("demo-orm"), [pack], deny), undefined);
  assert.equal(
    rawSqlBlindSpot(
      { ...manifest(), "api/package.json": manifest("demo-orm")["package.json"] },
      [pack],
      deny,
    ),
    undefined,
  );
  for (const rawSql of [
    { enforce: "deny", methods: ["execute"] },
    { enforce: "deny", calls: ["query"] },
    { enforce: "off" },
  ])
    assert.equal(rawSqlBlindSpot(manifest(), [], guard(rawSql)), undefined);
  assert.equal(emptyPolicy().rawSql.enforce, "off");
});

test("a package that a pack describes, a type package and an own package are not unchecked", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "code-assist-limits-"));
  try {
    const version = "12.7.2";
    const nest = ["@nestjs/common", "@nestjs/core"];
    const names = [...nest, "@types/node", "@demo/shared", "no-pack"];
    for (const [name, text] of Object.entries({
      "package.json": JSON.stringify({
        name: "demo",
        dependencies: Object.fromEntries(names.map((x) => [x, version])),
      }),
      "package-lock.json": JSON.stringify({
        lockfileVersion: 3,
        packages: Object.fromEntries(nest.map((x) => ["node_modules/" + x, { version }])),
      }),
      "shared/package.json": '{"name":"@demo/shared"}',
      ".code-assist/config.json": '{"enabled":true,"documentation":false}',
      "src/a.ts": "export const a = 1;",
    })) {
      fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
      fs.writeFileSync(path.join(dir, name), text);
    }
    const result = spawnSync(process.execPath, [cli, "analyze"], { cwd: dir, encoding: "utf8" });
    assert.match(
      JSON.parse(result.stdout).notes.join("\n"),
      /1 dependency has no pack and is not checked: no-pack$/m,
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("analyze, check and the session start name what they did not check", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "code-assist-limits-"));
  try {
    for (const [name, text] of Object.entries({
      ...manifest("no-pack-a", "no-pack-b"),
      ".code-assist/config.json": '{"enabled":true,"documentation":false}',
      ".code-assist/policy.json": JSON.stringify(guard({ enforce: "deny" })),
      "src/a.ts": "export const a = 1;",
      "src/View.demo": "<b/>",
      "src/Other.demo": "<b/>",
    })) {
      fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
      fs.writeFileSync(path.join(dir, name), text);
    }
    assert.equal(countFiles(dir, ["demo"]), 2);
    assert.equal(countFiles(dir, []), 0);
    const run = (args, input) => {
      const result = spawnSync(process.execPath, [cli, ...args], {
        cwd: dir,
        encoding: "utf8",
        ...(input ? { input: JSON.stringify(input) } : {}),
      });
      assert.equal(result.stderr, "");
      return JSON.parse(result.stdout);
    };
    for (const args of [["analyze"], ["check"], ["check", "--summary"]]) {
      const notes = run(args).notes.join("\n");
      assert.match(notes, /POLICY-RAW-SQL-001 is set to "deny" but checks nothing/, args.join(" "));
      assert.match(notes, /2 dependencies have no pack and are not checked: no-pack-a, no-pack-b/);
    }
    const start = run(["hook"], { hook_event_name: "SessionStart", session_id: "s", cwd: dir });
    assert.match(start.hookSpecificOutput.additionalContext, /checks nothing/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
