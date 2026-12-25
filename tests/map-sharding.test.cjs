"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const {
  readProjectMap,
  renderProjectMapFiles,
  shardRelPath,
  shouldShardMap,
  writeMapJsonl,
  writeProjectMap,
} = require("../.build/map-store");

const CLI = path.resolve(__dirname, "..", "plugins", "claude", "dist", "cli.cjs");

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

function git(cwd, args) {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Test",
      GIT_AUTHOR_EMAIL: "test@example.com",
      GIT_COMMITTER_NAME: "Test",
      GIT_COMMITTER_EMAIL: "test@example.com",
    },
  });
}

function runCli(cwd, args, stdin) {
  try {
    const stdout = execFileSync(process.execPath, [CLI, ...args], {
      cwd,
      input: stdin,
      encoding: "utf8",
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

test("shardRelPath maps consumers safely and rejects traversal", () => {
  assert.equal(shardRelPath(""), ".code-assist/map/_root.jsonl");
  assert.equal(shardRelPath("apps/api"), ".code-assist/map/apps/api.jsonl");
  assert.equal(
    shardRelPath("packages/shared"),
    ".code-assist/map/packages/shared.jsonl",
  );
  assert.throws(() => shardRelPath("../escape"), /Invalid consumer/);
  assert.throws(() => shardRelPath("/abs"), /Invalid consumer/);
  assert.throws(() => shardRelPath("_root"), /Reserved consumer/);
  assert.throws(() => shardRelPath("apps/api.jsonl"), /Invalid consumer/);
});

test("shouldShardMap respects threshold, consumer count, and explicit overrides", () => {
  const rec = (consumer, i) => ({
    kind: "file",
    consumer,
    file: `${consumer ? consumer + "/" : ""}f${i}.ts`,
    sha256: "abc",
  });
  const singleConsumer = [rec("", 1), rec("", 2), rec("", 3)];
  const multiConsumer = [rec("apps/api", 1), rec("packages/shared", 2), rec("apps/api", 3)];

  assert.equal(shouldShardMap(singleConsumer, { shardThreshold: 2 }), false);
  assert.equal(shouldShardMap(singleConsumer, { sharded: true }), true);
  assert.equal(shouldShardMap(multiConsumer, { shardThreshold: 5 }), false);
  assert.equal(shouldShardMap(multiConsumer, { shardThreshold: 3 }), true);
  assert.equal(
    shouldShardMap(multiConsumer, { sharded: false, shardThreshold: 1 }),
    false,
  );
});

test("writeProjectMap and readProjectMap handle sharding, selective updates, pruning, and mode transitions", () => {
  const dir = mkdtemp("code-assist-shard-unit-");
  try {
    const meta = { kind: "meta", version: 2, packRelease: "v1" };
    const records = [
      { kind: "file", consumer: "apps/api", file: "apps/api/a.ts", sha256: "h1" },
      { kind: "file", consumer: "packages/shared", file: "packages/shared/s.ts", sha256: "h2" },
    ];

    // Start in single mode
    writeMapJsonl(dir, meta, records);
    assert.equal(fs.existsSync(path.join(dir, ".code-assist/map.jsonl")), true);

    // Transition to sharded mode removes legacy single file
    const w1 = writeProjectMap(dir, meta, records, { sharded: true });
    assert.equal(w1.mode, "sharded");
    assert.deepEqual(w1.writtenFiles.sort(), [
      ".code-assist/map/apps/api.jsonl",
      ".code-assist/map/packages/shared.jsonl",
    ]);
    assert.deepEqual(w1.removedFiles, [".code-assist/map.jsonl"]);
    assert.equal(fs.existsSync(path.join(dir, ".code-assist/map.jsonl")), false);

    // Selective update only rewrites the changed consumer's shard
    const updatedRecords = [
      { kind: "file", consumer: "apps/api", file: "apps/api/a.ts", sha256: "h1-updated" },
      { kind: "file", consumer: "packages/shared", file: "packages/shared/s.ts", sha256: "h2" },
    ];
    const w2 = writeProjectMap(dir, meta, updatedRecords, { sharded: true });
    assert.deepEqual(w2.writtenFiles, [".code-assist/map/apps/api.jsonl"]);
    assert.deepEqual(w2.removedFiles, []);

    // O(1) single-consumer read
    const onlyApi = readProjectMap(dir, { consumer: "apps/api" });
    assert.equal(onlyApi.mode, "sharded");
    assert.equal(onlyApi.map.records.length, 1);
    assert.equal(onlyApi.map.records[0].sha256, "h1-updated");

    // Full merged read
    const full = readProjectMap(dir);
    assert.equal(full.mode, "sharded");
    assert.equal(full.map.records.length, 2);

    // Removing a consumer prunes its shard file and empty dirs
    const w3 = writeProjectMap(dir, meta, [updatedRecords[0]], { sharded: true });
    assert.deepEqual(w3.removedFiles, [".code-assist/map/packages/shared.jsonl"]);
    assert.equal(
      fs.existsSync(path.join(dir, ".code-assist/map/packages/shared.jsonl")),
      false,
    );
    assert.equal(fs.existsSync(path.join(dir, ".code-assist/map/packages")), false);

    // Transition back to single mode removes shard files
    const w4 = writeProjectMap(dir, meta, [updatedRecords[0]], { sharded: false });
    assert.equal(w4.mode, "single");
    assert.deepEqual(w4.writtenFiles, [".code-assist/map.jsonl"]);
    assert.deepEqual(w4.removedFiles, [".code-assist/map/apps/api.jsonl"]);
    assert.equal(fs.existsSync(path.join(dir, ".code-assist/map.jsonl")), true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("CLI analyze --sharded, query --consumer, staged --check-map, and autoUpdateMap work end-to-end", () => {
  const dir = mkdtemp("code-assist-shard-cli-");
  try {
    writeFiles(dir, {
      "package.json": JSON.stringify({ name: "mono", private: true }),
      "apps/api/package.json": JSON.stringify({ name: "api", version: "1.0.0" }),
      "apps/api/src/user.entity.ts": "export class User { id!: string; name!: string; }\n",
      "apps/api/src/users.repository.ts": [
        'import { User } from "./user.entity";',
        "export class UsersRepository {",
        "  listUsers(): User[] { return []; }",
        "}",
      ].join("\n"),
      "packages/shared/package.json": JSON.stringify({ name: "shared", version: "1.0.0" }),
      "packages/shared/src/format.ts": "export function formatLabel(x: string): string { return x.trim(); }\n",
      ".code-assist/config.json": JSON.stringify({ enabled: true, autoUpdateMap: true }),
      ".code-assist/policy.json": JSON.stringify({
        version: 1,
        map: { shardThreshold: 2 },
      }),
    });

    git(dir, ["init"]);
    git(dir, ["add", "."]);
    git(dir, ["commit", "-m", "init"]);

    // 1. analyze --update-map auto-shards because multi-consumer & >= 2 records
    const a1 = runCli(dir, ["analyze", "--update-map"]);
    assert.equal(a1.status, 0, a1.stderr + a1.stdout);
    const out1 = JSON.parse(a1.stdout);
    assert.equal(out1.map.mode, "sharded");
    assert.equal(out1.map.written, true);
    assert.ok(out1.map.files.includes(".code-assist/map/apps/api.jsonl"));
    assert.ok(out1.map.files.includes(".code-assist/map/packages/shared.jsonl"));
    assert.equal(fs.existsSync(path.join(dir, ".code-assist/map.jsonl")), false);

    // 2. query --consumer reads shard cleanly
    const q1 = runCli(dir, ["query", "--consumer", "apps/api", "--kind", "method"]);
    assert.equal(q1.status, 0, q1.stderr);
    const qOut = JSON.parse(q1.stdout);
    assert.equal(qOut.mode, "sharded");
    assert.equal(qOut.total, 1);
    assert.equal(qOut.results[0].name, "listUsers");

    // 3. staged --check-map fails when shards are not staged
    const s1 = runCli(dir, ["staged", "--check-map"]);
    assert.equal(s1.status, 1);
    assert.equal(JSON.parse(s1.stdout).mapCheck.ok, false);

    // 4. stage all shards -> staged --check-map passes
    git(dir, ["add", ".code-assist/map"]);
    const s2 = runCli(dir, ["staged", "--check-map"]);
    assert.equal(s2.status, 0, s2.stderr + s2.stdout);
    assert.equal(JSON.parse(s2.stdout).mapCheck.ok, true);

    // 5. Modify apps/api source without updating shard -> staged --check-map fails
    writeFiles(dir, {
      "apps/api/src/users.repository.ts": [
        'import { User } from "./user.entity";',
        "export class UsersRepository {",
        "  listUsers(): User[] { return []; }",
        "  getUser(id: string): User | null { return null; }",
        "}",
      ].join("\n"),
    });
    git(dir, ["add", "apps/api/src/users.repository.ts"]);
    const s3 = runCli(dir, ["staged", "--check-map"]);
    assert.equal(s3.status, 1);
    assert.equal(JSON.parse(s3.stdout).mapCheck.ok, false);

    // 6. SessionStart autoUpdateMap refreshes only apps/api shard
    const sharedBefore = fs.readFileSync(
      path.join(dir, ".code-assist/map/packages/shared.jsonl"),
      "utf8",
    );
    const sess = runCli(
      dir,
      ["hook"],
      JSON.stringify({ hook_event_name: "SessionStart", session_id: "s-shard", cwd: dir }),
    );
    assert.equal(sess.status, 0, sess.stderr);
    const sharedAfter = fs.readFileSync(
      path.join(dir, ".code-assist/map/packages/shared.jsonl"),
      "utf8",
    );
    assert.equal(sharedAfter, sharedBefore);
    const refreshedApi = readProjectMap(dir, { consumer: "apps/api" });
    assert.ok(refreshedApi.map.records.some((r) => r.kind === "method" && r.name === "getUser"));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
