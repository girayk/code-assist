const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const http = require("node:http");
const crypto = require("node:crypto");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { loadPackEntries } = require("../.build/pack");
const { hash } = require("../.build/model");
const { writePanelGrant } = require("../.build/panel/files");

test("same installed CLI follows only verified compatible updates and keeps ordinary shell behavior", async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "assist-channel-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  let cwd = path.join(tmp, "project");
  fs.mkdirSync(cwd);
  const file = (f) => path.join(cwd, f);
  const write = (f, v) => fs.writeFileSync(file(f), JSON.stringify(v));
  const installed = path.resolve("plugins/claude/dist");
  const artifact = () =>
    ["engine.cjs", "cli.cjs", "typescript.cjs"].map((f) =>
      hash(fs.readFileSync(path.join(installed, f), "utf8")),
    );
  const before = artifact();
  const run = async (...args) =>
    (
      await promisify(execFile)(
        process.execPath,
        [path.join(installed, "cli.cjs"), ...args],
        {
          cwd,
          env: {
            ...process.env,
            CLAUDE_PLUGIN_DATA: tmp,
            CODE_ASSIST_PACK_CACHE: path.join(tmp, "cache"),
          },
        },
      )
    ).stdout;
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  const sign = (s) =>
    crypto.sign(null, Buffer.from(s), privateKey).toString("base64");
  const routes = new Map(),
    requests = [];
  const server = http.createServer((req, res) => {
    requests.push(req.url);
    const text = routes.get(req.url);
    res.writeHead(text ? 200 : 404);
    res.end(text);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => server.close());
  const channel = "/catalog-v2/channel.json";
  const entries = loadPackEntries("packs").filter((e) =>
    ["vite", "zod"].includes(e.pack.name),
  );
  assert.equal(entries.length, 2);
  const dependencies = Object.fromEntries(
    entries.map(({ pack: p }) => [p.dependency, p.version]),
  );
  write("package.json", { dependencies });
  write("package-lock.json", {
    lockfileVersion: 3,
    packages: Object.fromEntries(
      entries.map(({ pack: p }) => [
        "node_modules/" + p.dependency,
        { version: p.version },
      ]),
    ),
  });
  fs.writeFileSync(file("app.ts"), "export const x = 1;");
  const packs = [];
  function publish(n) {
    const release = "catalog-2026.12.31." + n,
      commit = String(n).repeat(40);
    for (const { pack: p, dir, files } of entries) {
      const digests = {};
      for (const f of files) {
        let body = fs.readFileSync(path.join("packs", f), "utf8");
        if (n === 2 && f.endsWith("/pack.json")) {
          const raw = JSON.parse(body);
          if (p.name === "vite") raw.ruleDefaults = { "VITE-001": "ignore" };
          else raw.futureFeature = true;
          body = JSON.stringify(raw);
        }
        routes.set("/" + commit + "/" + f, body);
        digests[f] = hash(body);
      }
      const releases = p.verifiedReleases ?? [];
      packs.push({
        id: dir,
        path: dir,
        line: path.basename(dir),
        ecosystem: "npm",
        name: p.name,
        dependency: p.dependency,
        version: p.version,
        requires: p.requires,
        releases: releases.map((r) => r.version).sort(),
        releaseRequires: Object.fromEntries(
          releases.map((r) => [r.version, r.requires ?? p.requires]),
        ),
        documents: p.manifest?.document ? [p.manifest.document.file] : [],
        pathExtensions: [...(p.files?.pathExtensions ?? [])].sort(),
        files: digests,
        commit,
        packVersion: "1.0." + n,
        packFormat: 1,
        minEngineVersion:
          n === 2 && p.name === "zod"
            ? "99.0.0"
            : n === 2
              ? "1.0.0-pre.4"
              : "1.0.0-pre.2",
      });
    }
    const index = JSON.stringify({ indexFormat: 2, release, commit, packs });
    routes.set("/" + release + "/index.json", index);
    routes.set("/" + release + "/index.json.sig", sign(index));
    const payload = JSON.stringify({
      release,
      commit,
      indexSha256: hash(index),
    });
    routes.set(channel, JSON.stringify({ payload, signature: sign(payload) }));
  }
  publish(1);
  const initial = routes.get(channel);
  const init = [
    "init",
    "--channel",
    "http://127.0.0.1:" + server.address().port + channel,
    "--public-key",
    publicKey.export({ type: "spki", format: "pem" }),
    "--no-report",
  ];
  await run(...init);
  const lock = () =>
    JSON.parse(fs.readFileSync(file(".code-assist/packs-lock.v2.json")));
  const old = lock();
  assert.equal(Object.keys(old.packs).length, 2);
  const shell = require("node:child_process").spawnSync(process.execPath,
    [path.join(installed, "cli.cjs"), "hook"], {
      cwd, env: {...process.env, CLAUDE_PROJECT_DIR: cwd, CODE_ASSIST_PACK_CACHE: path.join(tmp,"cache")},
      encoding:"utf8", input:JSON.stringify({session_id:"shell",cwd,hook_event_name:"PreToolUse",tool_name:"Bash",tool_input:{command:"echo hello"}}),
    });
  assert.equal(shell.status,0,shell.stderr);
  assert.deepEqual(JSON.parse(shell.stdout || "{}"),{});
  const key = "npm/vite/v8#VITE-001";
  const rule = async () => JSON.parse(await run("policy","rule",key)).rules[0];
  assert.equal((await rule()).publisher,"accept");
  await assert.rejects(run("policy","rule",key,"ignore"));
  const managedFixture = process.env.TEST_MANAGED_FIXTURE === "/test-admin";
  if (managedFixture) {
    fs.writeFileSync("/test-admin/managed-settings.json", await run("policy","profile"), {flag:"wx"});
    fs.writeFileSync("/test-admin/code-assist.json", JSON.stringify({
      project: cwd, verifiedManualHost: "2.1.358", cli: before[1],
    }), {flag:"wx"});
    await run("policy","enroll");
    await run("policy","rule",key,"ask");
    assert.equal((await rule()).effective,"ask");
  }
  publish(2);
  const update = () => {
    writePanelGrant(tmp, "update-packs");
    return run("panel", "run", tmp, "update-packs");
  };
  writePanelGrant(tmp, "check-updates");
  await run("panel", "run", tmp, "check-updates");
  const status = JSON.parse(await run("panel", "state"));
  assert.ok(status.packUpdate.hasUpdate);
  assert.deepEqual(lock(), old);
  await update();
  const current = lock();
  assert.ok(current.packs["npm/vite/v8@1.0.2"]);
  assert.deepEqual(
    current.packs["npm/zod/v4@1.0.1"],
    old.packs["npm/zod/v4@1.0.1"],
  );
  assert.ok(
    !requests.some((r) => r.startsWith("/" + "2".repeat(40) + "/npm/zod/")),
  );
  assert.equal((await rule()).publisher,"ignore");
  assert.equal((await rule()).packVersion,"1.0.2");
  routes.set(channel, initial);
  await assert.rejects(update());
  assert.deepEqual(lock(), current);
  const count = requests.length;
  await run("sync", "--offline");
  await run("analyze");
  assert.equal(requests.length, count);
  assert.match(
    fs.readFileSync(file(".code-assist/report/report.md"), "utf8"),
    /npm\/vite\/v8@1\.0\.2/,
  );
  if (managedFixture) {
    assert.equal((await rule()).effective,"ask");
    assert.deepEqual(artifact(), before);
    return;
  }
  const firstProject = cwd;
  for (const cached of [true, false]) {
    cwd = path.join(tmp, "legacy-" + cached);
    fs.mkdirSync(file(".code-assist"), { recursive: true });
    for (const name of [
      "package.json",
      "package-lock.json",
      ".code-assist/config.json",
    ]) {
      fs.copyFileSync(path.join(firstProject, name), file(name));
    }
    const legacy = ".code-assist/packs-lock.json";
    write(legacy, {
      lockVersion: 1,
      url: "https://example.org",
      release: "v1",
      indexSha256: "0".repeat(64),
      packs: {},
      consumers: {},
    });
    const original = fs.readFileSync(file(legacy), "utf8");
    if (!cached)
      fs.renameSync(path.join(tmp, "cache"), path.join(tmp, "saved-cache"));
    await assert.rejects(run(...init), /--migrate/);
    assert.equal(fs.existsSync(file(".code-assist/packs-lock.v2.json")), false);
    const result = JSON.parse(await run(...init, "--migrate"));
    assert.match(result.warning, /Legacy/);
    assert.equal(fs.readFileSync(file(legacy), "utf8"), original);
    assert.deepEqual(lock(), old);
    assert.equal(result.downloaded.length, cached ? 0 : 2);
    await run("sync", "--offline");
  }
  assert.deepEqual(artifact(), before);
  t.diagnostic("engine, CLI, compiler SHA-256 " + before.join(" "));
});
