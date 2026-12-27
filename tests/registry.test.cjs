const { test } = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync, spawn } = require("node:child_process");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { hash } = require("../.build/model");
const { loadPackEntries } = require("../.build/pack");
const { loadCachedPacks, syncPacks } = require("../.build/registry");

function runCli(args, cwd, env, stdin) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.resolve("plugins/claude/dist/cli.cjs"), ...args], {
      cwd,
      env,
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "", stderr = "";
    child.stdout.on("data", (c) => (stdout += c));
    child.stderr.on("data", (c) => (stderr += c));
    child.on("error", reject);
    child.on("close", (status) => resolve({ status, stdout, stderr }));
    if (stdin !== undefined) child.stdin.write(stdin);
    child.stdin.end();
  });
}

function makeTemp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "assist-reg-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

async function startServer(t, files) {
  const requests = [];
  const server = http.createServer((req, res) => {
    const key = (req.url || "/").replace(/^\/+/, "");
    requests.push(key);
    if (Object.hasOwn(files, key)) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(files[key]);
    } else {
      res.writeHead(404);
      res.end("not found");
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const { port } = server.address();
  return { url: `http://127.0.0.1:${port}`, requests };
}

test("build-index generates deterministic index and sync downloads only matching packs", async (t) => {
  const tmp = makeTemp(t);
  const indexFile = path.join(tmp, "index.json");
  const commit = "a".repeat(40);
  execFileSync(
    process.execPath,
    [
      "scripts/build-index.cjs",
      "--dir",
      "packs",
      "--out",
      indexFile,
      "--release",
      "v2026.12.18",
      "--commit",
      commit,
    ],
    { encoding: "utf8" },
  );
  const indexText = fs.readFileSync(indexFile, "utf8");
  const index = JSON.parse(indexText);
  const indexSha = hash(indexText);
  assert.equal(index.indexFormat, 1);
  assert.equal(index.packFormat, 1);
  assert.deepEqual(
    index.packs.map((entry) => [entry.path, Object.keys(entry.files).sort()]),
    loadPackEntries("packs").map((entry) => [entry.dir, [...entry.files].sort()]),
  );

  const served = { "index.json": indexText };
  for (const entry of index.packs) {
    for (const rel of Object.keys(entry.files)) {
      served[rel] = fs.readFileSync(path.join("packs", rel), "utf8");
    }
  }
  const { url, requests } = await startServer(t, served);

  const project = path.join(tmp, "project");
  const cacheDir = path.join(tmp, "cache");
  fs.mkdirSync(project, { recursive: true });
  fs.writeFileSync(
    path.join(project, "package.json"),
    JSON.stringify({
      dependencies: { "@sveltejs/kit": "3.5.3", "unlisted-lib": "1.0.0" },
    }),
  );

  // First sync fetches only index.json + sveltekit pack.
  const first = await syncPacks({
    root: project,
    baseUrl: url,
    release: "v2026.12.18",
    indexSha256: indexSha,
    cacheDir,
  });
  assert.deepEqual(first.downloaded, ["sveltekit"]);
  assert.deepEqual(first.cached, []);
  assert.deepEqual(first.missing, []);
  assert.deepEqual(requests, [
    "index.json",
    "npm/@sveltejs/kit/v3/pack.json",
  ]);

  // Second sync hits cache with zero HTTP requests.
  requests.length = 0;
  const second = await syncPacks({
    root: project,
    baseUrl: url,
    release: "v2026.12.18",
    indexSha256: indexSha,
    cacheDir,
  });
  assert.deepEqual(second.downloaded, []);
  assert.deepEqual(second.cached, ["sveltekit"]);
  assert.deepEqual(requests, []);

  // Offline sync succeeds when cached, reports missing when a new dep is added.
  fs.writeFileSync(
    path.join(project, "package.json"),
    JSON.stringify({ dependencies: { "@sveltejs/kit": "3.5.3", next: "16.5.2" } }),
  );
  const off = await syncPacks({
    root: project,
    baseUrl: url,
    release: "v2026.12.18",
    indexSha256: indexSha,
    cacheDir,
    offline: true,
  });
  assert.deepEqual(off.cached, ["sveltekit"]);
  assert.deepEqual(off.missing, ["nextjs"]);
  assert.deepEqual(requests, []);

  // Loading cached packs verifies digests and rejects tampered or rogue files.
  const releaseDir = path.join(cacheDir, "v2026.12.18");
  const loaded = loadCachedPacks(releaseDir, indexSha);
  assert.deepEqual(
    loaded.packs.map((p) => p.name),
    ["sveltekit"],
  );

  // Tampered cached file fails closed.
  const cachedPack = path.join(releaseDir, "packs/npm/@sveltejs/kit/v3/pack.json");
  const original = fs.readFileSync(cachedPack, "utf8");
  fs.writeFileSync(cachedPack, original + "\n");
  assert.throws(
    () => loadCachedPacks(releaseDir, indexSha),
    /digest mismatch/,
  );
  fs.writeFileSync(cachedPack, original);

  // Extra rogue release file in cache fails closed.
  const rogueDir = path.join(releaseDir, "packs/npm/@sveltejs/kit/v3/releases");
  fs.mkdirSync(rogueDir, { recursive: true });
  fs.writeFileSync(
    path.join(rogueDir, "3.5.2.json"),
    JSON.stringify({
      version: "3.5.2",
      requires: {},
      rules: {
        "SVELTE-001": {
          source: "https://example.invalid/s",
          contract: "https://example.invalid/c",
        },
      },
    }),
  );
  assert.throws(() => loadCachedPacks(releaseDir, indexSha));
  fs.rmSync(rogueDir, { recursive: true, force: true });
});

test("sync rejects bad index digest, tampered download, and non-https remote URL", async (t) => {
  const tmp = makeTemp(t);
  const project = path.join(tmp, "project");
  fs.mkdirSync(project, { recursive: true });
  fs.writeFileSync(
    path.join(project, "package.json"),
    JSON.stringify({ dependencies: { "@sveltejs/kit": "3.5.3" } }),
  );
  const kitText = fs.readFileSync(
    "packs/npm/@sveltejs/kit/v3/pack.json",
    "utf8",
  );
  const index = {
    indexFormat: 1,
    packFormat: 1,
    release: "v1",
    commit: "b".repeat(40),
    packs: [
      {
        name: "sveltekit",
        ecosystem: "npm",
        dependency: "@sveltejs/kit",
        line: "v3",
        version: "3.5.3",
        releases: [],
        requires: {},
        pathExtensions: ["svelte"],
        documents: [],
        path: "npm/@sveltejs/kit/v3",
        files: { "npm/@sveltejs/kit/v3/pack.json": hash(kitText) },
      },
    ],
  };
  const indexText = JSON.stringify(index);
  const { url } = await startServer(t, {
    "index.json": indexText,
    "npm/@sveltejs/kit/v3/pack.json": kitText + " ",
  });

  await assert.rejects(
    syncPacks({
      root: project,
      baseUrl: "http://example.com/packs",
      release: "v1",
      indexSha256: hash(indexText),
      cacheDir: path.join(tmp, "c0"),
    }),
    /https:\/\//,
  );
  await assert.rejects(
    syncPacks({
      root: project,
      baseUrl: url,
      release: "v1",
      indexSha256: "0".repeat(64),
      cacheDir: path.join(tmp, "c1"),
    }),
    /index digest mismatch/,
  );
  await assert.rejects(
    syncPacks({
      root: project,
      baseUrl: url,
      release: "v1",
      indexSha256: hash(indexText),
      cacheDir: path.join(tmp, "c2"),
    }),
    /file digest mismatch/,
  );
});

test("sync reads a public file without a token that GitHub rejects", async (t) => {
  const tmp = makeTemp(t);
  const base = "https://raw.githubusercontent.com/acme/packs/v1";
  const packText = fs.readFileSync("packs/npm/@sveltejs/kit/v3/pack.json", "utf8");
  const file = "npm/@sveltejs/kit/v3/pack.json";
  const pack = loadPackEntries("packs").find((e) => e.dir + "/pack.json" === file).pack;
  const indexText = JSON.stringify({
    indexFormat: 1,
    packFormat: 1,
    minEngineVersion: "0.1.0",
    release: "v1",
    commit: "a".repeat(40),
    packs: [
      {
        name: pack.name,
        ecosystem: "npm",
        dependency: pack.dependency,
        line: "v3",
        version: pack.version,
        releases: [],
        requires: pack.requires,
        pathExtensions: [...(pack.files?.pathExtensions ?? [])].sort(),
        documents: [],
        path: "npm/@sveltejs/kit/v3",
        files: { [file]: hash(packText) },
      },
    ],
  });
  fs.writeFileSync(
    path.join(tmp, "package.json"),
    JSON.stringify({ dependencies: { "@sveltejs/kit": pack.version } }),
  );
  const real = { fetch: globalThis.fetch, token: process.env.GH_TOKEN };
  t.after(() => {
    globalThis.fetch = real.fetch;
    if (real.token === undefined) delete process.env.GH_TOKEN;
    else process.env.GH_TOKEN = real.token;
  });
  process.env.GH_TOKEN = "expired";
  let rejected = 0;
  let served = { [base + "/" + file]: packText };
  globalThis.fetch = async (input, init) => {
    if (init?.headers?.Authorization) {
      rejected++;
      return new Response("", { status: 404 });
    }
    const url = String(input);
    const text = url.endsWith("/index.json") ? indexText : served[url];
    return new Response(text ?? "", { status: text === undefined ? 404 : 200 });
  };
  const options = { root: tmp, baseUrl: base, release: "v1", indexSha256: hash(indexText) };
  const result = await syncPacks({ ...options, cacheDir: path.join(tmp, "a") });
  assert.deepEqual(result.downloaded, [pack.name]);
  assert.equal(rejected, 2);
  // A file that does not exist still fails.
  served = {};
  await assert.rejects(
    syncPacks({ ...options, cacheDir: path.join(tmp, "b") }),
    /HTTP 404/,
  );
});

test("cli sync and check work end-to-end with external registry cache", async (t) => {
  const tmp = makeTemp(t);
  const indexFile = path.join(tmp, "index.json");
  execFileSync(process.execPath, [
    "scripts/build-index.cjs",
    "--dir",
    "packs",
    "--out",
    indexFile,
    "--release",
    "v2026.12.18",
  ]);
  const indexText = fs.readFileSync(indexFile, "utf8");
  const indexSha = hash(indexText);
  const index = JSON.parse(indexText);
  const served = { "index.json": indexText };
  for (const entry of index.packs) {
    for (const rel of Object.keys(entry.files)) {
      served[rel] = fs.readFileSync(path.join("packs", rel), "utf8");
    }
  }
  const { url } = await startServer(t, served);

  const project = path.join(tmp, "app");
  const cacheDir = path.join(tmp, "cache");
  fs.mkdirSync(path.join(project, ".code-assist"), { recursive: true });
  fs.writeFileSync(
    path.join(project, ".code-assist/config.json"),
    JSON.stringify({
      enabled: true,
      documentation: false,
      registry: { url, release: "v2026.12.18", indexSha256: indexSha },
    }),
  );
  fs.writeFileSync(
    path.join(project, "package.json"),
    JSON.stringify({ dependencies: { "@sveltejs/kit": "3.5.3" } }),
  );
  fs.writeFileSync(
    path.join(project, "package-lock.json"),
    JSON.stringify({
      packages: { "node_modules/@sveltejs/kit": { version: "3.5.3" } },
    }),
  );
  fs.writeFileSync(path.join(project, "index.ts"), "export const x = 1;\n");

  const env = { ...process.env, CODE_ASSIST_PACK_CACHE: cacheDir };
  const syncRun = await runCli(["sync"], project, env);
  assert.equal(syncRun.status, 0, syncRun.stderr);
  assert.deepEqual(JSON.parse(syncRun.stdout).downloaded, ["sveltekit"]);

  const checkRun = await runCli(["check"], project, env);
  assert.equal(checkRun.status, 0, checkRun.stderr);
  const report = JSON.parse(checkRun.stdout);
  assert.deepEqual(
    report.bindings.map((b) => b.pack),
    ["sveltekit"],
  );
  // Deterministic guide was written into the cache directory.
  const guidePath = path.join(cacheDir, "v2026.12.18/guides/sveltekit.md");
  assert.ok(fs.existsSync(guidePath));
  assert.equal(
    fs.readFileSync(guidePath, "utf8"),
    fs.readFileSync("plugins/claude/dist/sveltekit.md", "utf8"),
  );
});

test("SessionStart autoSync populates cache and guides for Read receipt enforcement", async (t) => {
  const tmp = makeTemp(t);
  const indexFile = path.join(tmp, "index.json");
  execFileSync(process.execPath, [
    "scripts/build-index.cjs",
    "--dir",
    "packs",
    "--out",
    indexFile,
    "--release",
    "v2026.12.18",
  ]);
  const indexText = fs.readFileSync(indexFile, "utf8");
  const indexSha = hash(indexText);
  const index = JSON.parse(indexText);
  const served = { "index.json": indexText };
  for (const entry of index.packs) {
    for (const rel of Object.keys(entry.files)) {
      served[rel] = fs.readFileSync(path.join("packs", rel), "utf8");
    }
  }
  const { url, requests } = await startServer(t, served);

  const project = path.join(tmp, "web");
  const cacheDir = path.join(tmp, "cache");
  fs.mkdirSync(path.join(project, ".code-assist"), { recursive: true });
  fs.mkdirSync(path.join(project, "app"), { recursive: true });
  fs.writeFileSync(
    path.join(project, ".code-assist/config.json"),
    JSON.stringify({
      enabled: true,
      documentation: true,
      registry: {
        url,
        release: "v2026.12.18",
        indexSha256: indexSha,
        autoSync: true,
      },
    }),
  );
  fs.writeFileSync(
    path.join(project, "package.json"),
    JSON.stringify({ dependencies: { next: "16.5.2" } }),
  );
  fs.writeFileSync(
    path.join(project, "package-lock.json"),
    JSON.stringify({ packages: { "node_modules/next": { version: "16.5.2" } } }),
  );
  const pageFile = path.join(project, "app/page.tsx");
  fs.writeFileSync(pageFile, "export default function Page() { return null; }\n");

  const env = { ...process.env, CODE_ASSIST_PACK_CACHE: cacheDir };
  const hook = (payload) =>
    runCli(
      ["hook"],
      project,
      env,
      JSON.stringify({ session_id: "s1", cwd: project, ...payload }),
    );

  // SessionStart auto-syncs nextjs and points to cached guide.
  const start = await hook({ hook_event_name: "SessionStart" });
  assert.equal(start.status, 0, start.stderr);
  const guidePath = path.join(cacheDir, "v2026.12.18/guides/nextjs.md");
  const startCtx = JSON.parse(start.stdout).hookSpecificOutput.additionalContext;
  assert.match(startCtx, /Synced packs: nextjs/);
  assert.ok(startCtx.includes(guidePath));
  assert.ok(requests.includes("npm/next/v16/pack.json"));

  // Subsequent PreToolUse / PostToolUse must make ZERO network requests.
  requests.length = 0;
  const blocked = await hook({
    hook_event_name: "PreToolUse",
    tool_name: "Write",
    tool_input: {
      file_path: pageFile,
      content: "export default function Page() { return <div/>; }\n",
    },
  });
  assert.equal(blocked.status, 0, blocked.stderr);
  assert.equal(
    JSON.parse(blocked.stdout).hookSpecificOutput.permissionDecision,
    "deny",
  );
  assert.equal(requests.length, 0);

  // Tampered Read content does not record receipt.
  await hook({
    hook_event_name: "PostToolUse",
    tool_name: "Read",
    tool_input: { file_path: guidePath },
    tool_response: { file: { content: "forged" } },
  });
  const stillBlocked = await hook({
    hook_event_name: "PreToolUse",
    tool_name: "Write",
    tool_input: {
      file_path: pageFile,
      content: "export default function Page() { return <div/>; }\n",
    },
  });
  assert.equal(
    JSON.parse(stillBlocked.stdout).hookSpecificOutput.permissionDecision,
    "deny",
  );

  // Valid Read content unlocks editing.
  await hook({
    hook_event_name: "PostToolUse",
    tool_name: "Read",
    tool_input: { file_path: guidePath },
    tool_response: { file: { content: fs.readFileSync(guidePath, "utf8") } },
  });
  const allowed = await hook({
    hook_event_name: "PreToolUse",
    tool_name: "Write",
    tool_input: {
      file_path: pageFile,
      content: "export default function Page() { return <div/>; }\n",
    },
  });
  assert.equal(allowed.status, 0, allowed.stderr);
  assert.equal(allowed.stdout.trim(), "");
  assert.equal(requests.length, 0);
});

test("config resolves default registry pin and rejects partial overrides", (t) => {
  const { config } = require("../.build/workspace");
  const { DEFAULT_REGISTRY } = require("../.build/registry");
  const dir = makeTemp(t);
  fs.mkdirSync(path.join(dir, ".code-assist"), { recursive: true });
  const writeCfg = (obj) =>
    fs.writeFileSync(
      path.join(dir, ".code-assist/config.json"),
      JSON.stringify(obj),
    );

  writeCfg({ enabled: true, registry: { autoSync: true } });
  const resolved = config(dir);
  assert.equal(resolved.registry.url, DEFAULT_REGISTRY.url);
  assert.equal(resolved.registry.release, DEFAULT_REGISTRY.release);
  assert.equal(resolved.registry.indexSha256, DEFAULT_REGISTRY.indexSha256);
  assert.equal(resolved.registry.autoSync, true);

  writeCfg({ enabled: true, registry: { release: "v2099.01.01" } });
  assert.throws(() => config(dir), /Provide registry\.url and registry\.release/);
});

test("cli init isolates Next.js and NestJS projects sharing one pack cache via packs-lock.json", async (t) => {
  const { loadLockedPacks, readPacksLock } = require("../.build/registry");
  const tmp = makeTemp(t);
  const indexFile = path.join(tmp, "index.json");
  execFileSync(process.execPath, [
    "scripts/build-index.cjs",
    "--dir",
    "packs",
    "--out",
    indexFile,
    "--release",
    "v2026.12.18",
  ]);
  const indexText = fs.readFileSync(indexFile, "utf8");
  const indexSha = hash(indexText);
  const index = JSON.parse(indexText);
  const served = { "index.json": indexText };
  for (const entry of index.packs) {
    for (const rel of Object.keys(entry.files)) {
      served[rel] = fs.readFileSync(path.join("packs", rel), "utf8");
    }
  }
  const { url, requests } = await startServer(t, served);
  const cacheDir = path.join(tmp, "shared-cache");
  const env = { ...process.env, CODE_ASSIST_PACK_CACHE: cacheDir };

  // Project A: Next.js with bun.lock
  const projNext = path.join(tmp, "next-app");
  fs.mkdirSync(path.join(projNext, "app"), { recursive: true });
  fs.writeFileSync(
    path.join(projNext, "package.json"),
    JSON.stringify({ dependencies: { next: "16.5.2", "some-other": "1.0.0" } }),
  );
  fs.writeFileSync(
    path.join(projNext, "bun.lock"),
    JSON.stringify({
      lockfileVersion: 1,
      workspaces: { "": { dependencies: { next: "16.5.2", "some-other": "1.0.0" } } },
      packages: {
        next: ["next@16.5.2", "", {}, "sha512-x"],
        "some-other": ["some-other@1.0.0", "", {}, "sha512-y"],
      },
    }),
  );
  fs.writeFileSync(path.join(projNext, "app/page.tsx"), "export default function P(){return null}\n");

  // Project B: NestJS with yarn.lock
  const projNest = path.join(tmp, "nest-app");
  fs.mkdirSync(projNest, { recursive: true });
  fs.writeFileSync(
    path.join(projNest, "package.json"),
    JSON.stringify({
      dependencies: { "@nestjs/core": "12.7.2", "@nestjs/common": "12.7.2" },
    }),
  );
  fs.writeFileSync(
    path.join(projNest, "yarn.lock"),
    `# yarn lockfile v1\n\n"@nestjs/core@12.7.2":\n  version "12.7.2"\n\n"@nestjs/common@12.7.2":\n  version "12.7.2"\n`,
  );
  fs.writeFileSync(path.join(projNest, "main.ts"), "export const ok = 1;\n");

  // Init Project A (no .code-assist/config.json beforehand)
  const initA = await runCli(
    ["init", "--url", url, "--release", "v2026.12.18", "--sha256", indexSha, "--auto-sync"],
    projNext,
    env,
  );
  assert.equal(initA.status, 0, initA.stderr);
  const resA = JSON.parse(initA.stdout);
  assert.equal(resA.configCreated, true);
  assert.deepEqual(resA.packs, ["nextjs"]);
  assert.deepEqual(resA.downloaded, ["nextjs"]);
  assert.equal(resA.report.path, ".code-assist/report/report.md");
  assert.match(
    fs.readFileSync(path.join(projNext, resA.report.path), "utf8"),
    /\| `next` \| 16\.5\.2 \|/,
  );
  assert.equal(resA.consumers[""].packageManager, "bun");
  assert.deepEqual(resA.consumers[""].dependencies.next, {
    version: "16.5.2",
    pack: "nextjs",
  });

  // Start a session baseline in Project A before Project B touches the shared cache.
  const startA = await runCli(
    ["hook"],
    projNext,
    env,
    JSON.stringify({ session_id: "sess-a", cwd: projNext, hook_event_name: "SessionStart" }),
  );
  assert.equal(startA.status, 0, startA.stderr);

  // A report that cannot be written does not undo the initialization.
  fs.mkdirSync(path.join(projNest, ".code-assist"), { recursive: true });
  fs.writeFileSync(path.join(projNest, ".code-assist/report"), "");

  // Init Project B into the same shared cache.
  const initB = await runCli(
    ["init", "--url", url, "--release", "v2026.12.18", "--sha256", indexSha],
    projNest,
    env,
  );
  assert.equal(initB.status, 0, initB.stderr);
  const resB = JSON.parse(initB.stdout);
  assert.deepEqual(resB.packs, ["nestjs"]);
  assert.match(resB.report.error, /Invalid report folder.*analyze/);
  assert.equal(resB.report.path, undefined);
  assert.equal(resB.consumers[""].packageManager, "yarn");

  // Verify Project A only loads nextjs (not nestjs) and baseline stays valid!
  const lockA = readPacksLock(projNext);
  assert.deepEqual(
    loadLockedPacks(lockA, cacheDir).packs.map((p) => p.name),
    ["nextjs"],
  );
  const lockB = readPacksLock(projNest);
  assert.deepEqual(
    loadLockedPacks(lockB, cacheDir).packs.map((p) => p.name),
    ["nestjs"],
  );
  const resumeA = await runCli(
    ["hook"],
    projNext,
    env,
    JSON.stringify({ session_id: "sess-a", cwd: projNext, hook_event_name: "UserPromptSubmit" }),
  );
  assert.equal(resumeA.status, 0, resumeA.stderr);

  // Tampering with NestJS in the shared cache does NOT break Project A!
  const nestCached = path.join(
    cacheDir,
    "v2026.12.18/packs/npm/@nestjs/core/v12/pack.json",
  );
  fs.writeFileSync(nestCached, fs.readFileSync(nestCached, "utf8") + "\n");
  assert.deepEqual(
    loadLockedPacks(lockA, cacheDir).packs.map((p) => p.name),
    ["nextjs"],
  );
  assert.throws(() => loadLockedPacks(lockB, cacheDir), /digest mismatch/);

  // Clearing shared cache and running `sync` in Project A restores ONLY nextjs.
  fs.rmSync(path.join(cacheDir, "v2026.12.18/packs"), { recursive: true, force: true });
  requests.length = 0;
  const syncA = await runCli(["sync"], projNext, env);
  assert.equal(syncA.status, 0, syncA.stderr);
  assert.deepEqual(JSON.parse(syncA.stdout).downloaded, ["nextjs"]);
  assert.ok(requests.every((r) => r.startsWith("npm/next/")));
});

test("initProject preferLatest upgrades to a newer Ed25519-signed release and falls back when unsigned or tampered", async (t) => {
  const { generateKeyPairSync } = require("node:crypto");
  const { initProject, readPacksLock, signIndexText } = require("../.build/registry.js");
  const tmp = makeTemp(t);
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const privPem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  const pubPem = publicKey.export({ type: "spki", format: "pem" }).toString();

  const buildRel = (rel) => {
    const out = path.join(tmp, `index-${rel}.json`);
    execFileSync(process.execPath, [
      "scripts/build-index.cjs",
      "--dir",
      "packs",
      "--out",
      out,
      "--release",
      rel,
    ]);
    return fs.readFileSync(out, "utf8");
  };
  const v1Text = buildRel("v2026.12.18.1");
  const v2Text = buildRel("v2026.12.18.2");
  const v3Text = buildRel("v2026.12.18.3");
  const index = JSON.parse(v1Text);
  const packFiles = {};
  for (const entry of index.packs) {
    for (const rel of Object.keys(entry.files)) {
      packFiles[rel] = fs.readFileSync(path.join("packs", rel), "utf8");
    }
  }
  const served = {};
  for (const [rel, text, sig] of [
    ["v2026.12.18.1", v1Text, signIndexText(v1Text, privPem)],
    ["v2026.12.18.2", v2Text, signIndexText(v2Text, privPem)],
    ["v2026.12.18.3", v3Text, "AAAA_INVALID_SIG\n"],
  ]) {
    served[`${rel}/index.json`] = text;
    served[`${rel}/index.json.sig`] = sig;
    for (const [p, content] of Object.entries(packFiles)) {
      served[`${rel}/${p}`] = content;
    }
  }
  const { url } = await startServer(t, served);

  const consumers = [
    { consumer: "", packageManager: "npm", dependencies: { next: "16.5.2" } },
  ];

  // 1) Valid signed newer release (v2) is picked up automatically.
  const projOk = path.join(tmp, "proj-ok");
  fs.mkdirSync(projOk, { recursive: true });
  const cacheOk = path.join(tmp, "cache-ok");
  const resOk = await initProject({
    root: projOk,
    baseUrl: `${url}/v2026.12.18.1`,
    release: "v2026.12.18.1",
    indexSha256: hash(v1Text),
    publicKey: pubPem,
    cacheDir: cacheOk,
    consumers,
    preferLatest: true,
    discoverLatest: async () => "v2026.12.18.2",
  });
  assert.equal(resOk.release, "v2026.12.18.2");
  const lockOk = readPacksLock(projOk);
  assert.equal(lockOk.release, "v2026.12.18.2");
  assert.equal(lockOk.indexSha256, hash(v2Text));

  // 2) Tampered newer release (v3) fails signature check and falls back to pinned v1.
  const projBad = path.join(tmp, "proj-bad");
  fs.mkdirSync(projBad, { recursive: true });
  const cacheBad = path.join(tmp, "cache-bad");
  const resBad = await initProject({
    root: projBad,
    baseUrl: `${url}/v2026.12.18.1`,
    release: "v2026.12.18.1",
    indexSha256: hash(v1Text),
    publicKey: pubPem,
    cacheDir: cacheBad,
    consumers,
    preferLatest: true,
    discoverLatest: async () => "v2026.12.18.3",
  });
  assert.equal(resBad.release, "v2026.12.18.1");
  assert.equal(readPacksLock(projBad).release, "v2026.12.18.1");
  assert.match(resBad.fallback, /v2026\.12\.18\.1 because v2026\.12\.18\.3 .*signature/);
  assert.equal(resOk.fallback, undefined);

  // 3) A GitHub tag can hold another index.json than the signed release.
  // Index and signature then both come from the release.
  const projHub = path.join(tmp, "proj-hub");
  fs.mkdirSync(projHub, { recursive: true });
  const raw = "https://raw.githubusercontent.com/acme/packs/";
  const release = "https://github.com/acme/packs/releases/download/";
  const asked = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const target = String(input);
    asked.push(target);
    const key = target.startsWith(release)
      ? target.slice(release.length)
      : target.endsWith("/index.json")
        ? undefined
        : target.slice(raw.length);
    const text = key === undefined ? v1Text.replace("v2026.12.18.1", "dev") : served[key];
    return new Response(text ?? "", { status: text === undefined ? 404 : 200 });
  };
  t.after(() => (globalThis.fetch = real));
  const hub = (root, latest) =>
    initProject({
      root,
      baseUrl: raw + "v2026.12.18.1",
      release: "v2026.12.18.1",
      indexSha256: hash(v1Text),
      publicKey: pubPem,
      cacheDir: path.join(tmp, "cache-hub"),
      consumers,
      preferLatest: true,
      discoverLatest: async () => latest,
    });
  const resHub = await hub(projHub, "v2026.12.18.2");
  assert.equal(resHub.release, "v2026.12.18.2");
  assert.equal(resHub.fallback, undefined);
  assert.ok(asked.includes(release + "v2026.12.18.2/index.json"));
  assert.ok(!asked.includes(raw + "v2026.12.18.2/index.json"));
});
