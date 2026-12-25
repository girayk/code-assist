const { test } = require("node:test");
const assert = require("node:assert/strict");
const { generateKeyPairSync } = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { hash } = require("../.build/model");
const {
  checkPackUpdates,
  isPackUpdateDue,
  loadCachedPacks,
  signIndexText,
  syncPacks,
  verifyIndexSignature,
} = require("../.build/registry");

const cli = path.resolve(__dirname, "../plugins/claude/dist/cli.cjs");

function runCli(args, cwd, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cli, ...args], {
      cwd,
      env: { ...process.env, ...env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "",
      stderr = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("error", reject);
    child.on("close", (status) => resolve({ status, stdout, stderr }));
  });
}

function makeKeypair() {
  return generateKeyPairSync("ed25519", {
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });
}

test("signIndexText and verifyIndexSignature validate exact bytes and reject tampering", () => {
  const kp1 = makeKeypair();
  const kp2 = makeKeypair();
  const body = JSON.stringify({ indexFormat: 1, release: "v1" }) + "\n";
  const sig = signIndexText(body, kp1.privateKey);
  assert.equal(verifyIndexSignature(body, sig, kp1.publicKey), true);
  assert.equal(verifyIndexSignature(body + " ", sig, kp1.publicKey), false);
  assert.equal(verifyIndexSignature(body, sig, kp2.publicKey), false);
  assert.equal(verifyIndexSignature(body, "not-base64!!!", kp1.publicKey), false);
});

test("Ed25519 signed index rotates releases without hardcoding SHA-256 and rejects tampered index", async () => {
  const kp = makeKeypair();
  const wrongKp = makeKeypair();
  const packJson = JSON.stringify({
    format: 1,
    type: "library",
    name: "demo-lib",
    dependency: "demo-lib",
    version: "1.0.0",
    requires: {},
    evidence: ["https://example.com/demo"],
    selectors: [
      {
        feature: "init",
        kind: "call",
        from: "demo-lib",
        names: ["init"],
        argumentContract: {
          argument: 0,
          test: { kind: "nonNullish" },
          rule: {
            id: "DEMO-001",
            source: "https://example.com/demo#init",
            requirement: "init requires options",
            fix: "Pass options",
          },
        },
      },
    ],
  });
  const packRel = "npm/demo-lib/v1/pack.json";
  const makeRelease = (release) => {
    const idx =
      JSON.stringify(
        {
          indexFormat: 1,
          packFormat: 1,
          release,
          commit: "0".repeat(40),
          packs: [
            {
              name: "demo-lib",
              ecosystem: "npm",
              dependency: "demo-lib",
              line: "v1",
              version: "1.0.0",
              releases: [],
              requires: {},
              pathExtensions: [],
              documents: [],
              path: "npm/demo-lib/v1",
              files: { [packRel]: hash(packJson) },
            },
          ],
        },
        null,
        2,
      ) + "\n";
    return { idx, sig: signIndexText(idx, kp.privateKey) };
  };

  const r1 = makeRelease("v2026.12.90");
  const r2 = makeRelease("v2026.12.91");
  const served = {
    "/v2026.12.90/index.json": r1.idx,
    "/v2026.12.90/index.json.sig": r1.sig,
    [`/v2026.12.90/${packRel}`]: packJson,
    "/v2026.12.91/index.json": r2.idx,
    "/v2026.12.91/index.json.sig": r2.sig,
    [`/v2026.12.91/${packRel}`]: packJson,
    "/bad/index.json": r1.idx.replace("demo-lib", "evil-lib"),
    "/bad/index.json.sig": r1.sig,
  };

  const server = http.createServer((req, res) => {
    const data = served[req.url];
    if (data === undefined) {
      res.statusCode = 404;
      res.end("not found");
      return;
    }
    res.setHeader("content-type", "text/plain");
    res.end(data);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "code-assist-sig-"));
  const cacheDir = path.join(tmp, "cache");
  const projDir = path.join(tmp, "proj");
  const pubFile = path.join(tmp, "pub.pem");
  try {
    fs.mkdirSync(projDir, { recursive: true });
    fs.writeFileSync(pubFile, kp.publicKey);
    fs.writeFileSync(
      path.join(projDir, "package.json"),
      JSON.stringify({ dependencies: { "demo-lib": "1.0.0" } }),
    );
    fs.writeFileSync(
      path.join(projDir, "package-lock.json"),
      JSON.stringify({ packages: { "node_modules/demo-lib": { version: "1.0.0" } } }),
    );

    // 1. CLI init with --public-key (no --sha256!) verifies Ed25519 and writes lock + config
    const init1 = await runCli(
      [
        "init",
        "--url",
        `http://127.0.0.1:${port}/v2026.12.90`,
        "--release",
        "v2026.12.90",
        "--public-key",
        pubFile,
      ],
      projDir,
      { CODE_ASSIST_PACK_CACHE: cacheDir },
    );
    assert.equal(init1.status, 0, init1.stderr);
    const lock1 = JSON.parse(
      fs.readFileSync(path.join(projDir, ".code-assist", "packs-lock.json"), "utf8"),
    );
    assert.equal(lock1.release, "v2026.12.90");
    assert.equal(lock1.indexSha256, hash(r1.idx));
    assert.equal(lock1.signature, r1.sig.trim());

    // 2. Rotate to v2026.12.91 signed by the same key (zero SHA-256 update!)
    const init2 = await runCli(
      [
        "init",
        "--url",
        `http://127.0.0.1:${port}/v2026.12.91`,
        "--release",
        "v2026.12.91",
        "--public-key",
        pubFile,
      ],
      projDir,
      { CODE_ASSIST_PACK_CACHE: cacheDir },
    );
    assert.equal(init2.status, 0, init2.stderr);
    const lock2 = JSON.parse(
      fs.readFileSync(path.join(projDir, ".code-assist", "packs-lock.json"), "utf8"),
    );
    assert.equal(lock2.release, "v2026.12.91");
    assert.equal(lock2.indexSha256, hash(r2.idx));

    // 3. loadCachedPacks verifies signature offline and rejects wrong key
    const loaded = loadCachedPacks(
      path.join(cacheDir, "v2026.12.91"),
      undefined,
      kp.publicKey,
    );
    assert.equal(loaded.packs.length, 1);
    assert.throws(
      () =>
        loadCachedPacks(
          path.join(cacheDir, "v2026.12.91"),
          undefined,
          wrongKp.publicKey,
        ),
      /signature mismatch/,
    );

    // 4. Tampered index fails signature verification
    await assert.rejects(
      () =>
        syncPacks({
          root: projDir,
          baseUrl: `http://127.0.0.1:${port}/bad`,
          release: "v2026.12.90",
          publicKey: kp.publicKey,
          cacheDir: path.join(tmp, "cache-bad"),
        }),
      /Ed25519 signature verification failed/,
    );
  } finally {
    server.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("checkPackUpdates diffs only used packs, enforces Ed25519 signature, and honors autoUpdateHours schedule", async () => {
  const kp = generateKeyPairSync("ed25519", {
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });
  const makePackJson = (name, version, ruleId) =>
    JSON.stringify({
      format: 1,
      type: "library",
      name,
      dependency: name,
      version,
      requires: {},
      evidence: [`https://example.com/${name}`],
      selectors: [
        {
          feature: "init",
          kind: "call",
          from: name,
          names: ["init"],
          argumentContract: {
            argument: 0,
            test: { kind: "nonNullish" },
            rule: {
              id: ruleId,
              source: `https://example.com/${name}#init`,
              requirement: `${name} init requires options`,
              fix: "Pass options",
            },
          },
        },
      ],
    });
  const demoV1 = makePackJson("demo-lib", "1.0.0", "DEMO-U-001");
  const demoV2 = makePackJson("demo-lib", "1.1.0", "DEMO-U-001");
  const otherV1 = makePackJson("other-lib", "1.0.0", "OTHER-U-001");
  const otherV2 = makePackJson("other-lib", "1.2.0", "OTHER-U-001");
  const extraV1 = makePackJson("extra-lib", "1.0.0", "EXTRA-U-001");

  const makeEntry = (name, version, json) => ({
    name,
    ecosystem: "npm",
    dependency: name,
    line: "v1",
    version,
    releases: [],
    requires: {},
    pathExtensions: [],
    documents: [],
    path: `npm/${name}/v1`,
    files: { [`npm/${name}/v1/pack.json`]: hash(json) },
  });
  const makeIdx = (release, packs) => {
    const idx =
      JSON.stringify(
        {
          indexFormat: 1,
          packFormat: 1,
          release,
          commit: "b".repeat(40),
          packs,
        },
        null,
        2,
      ) + "\n";
    return { idx, sig: signIndexText(idx, kp.privateKey) };
  };

  // r1: demo v1 + other v1
  const r1 = makeIdx("v2026.12.90", [
    makeEntry("demo-lib", "1.0.0", demoV1),
    makeEntry("other-lib", "1.0.0", otherV1),
  ]);
  // r2: only unrelated other-lib changed -> hasUpdate MUST be false for demo-lib project!
  const r2 = makeIdx("v2026.12.91", [
    makeEntry("demo-lib", "1.0.0", demoV1),
    makeEntry("other-lib", "1.2.0", otherV2),
  ]);
  // r3: demo-lib updated + new extra-lib pack added for a project dep -> hasUpdate MUST be true!
  const r3 = makeIdx("v2026.12.92", [
    makeEntry("demo-lib", "1.1.0", demoV2),
    makeEntry("extra-lib", "1.0.0", extraV1),
    makeEntry("other-lib", "1.2.0", otherV2),
  ]);

  const served = {
    "/v2026.12.90/index.json": r1.idx,
    "/v2026.12.90/index.json.sig": r1.sig,
    "/v2026.12.90/npm/demo-lib/v1/pack.json": demoV1,
    "/v2026.12.91/index.json": r2.idx,
    "/v2026.12.91/index.json.sig": r2.sig,
    "/v2026.12.92/index.json": r3.idx,
    "/v2026.12.92/index.json.sig": r3.sig,
    "/v2026.12.92/npm/demo-lib/v1/pack.json": demoV2,
    "/v2026.12.92/npm/extra-lib/v1/pack.json": extraV1,
  };
  const server = http.createServer((req, res) => {
    const data = served[req.url];
    if (data === undefined) {
      res.statusCode = 404;
      res.end("not found");
      return;
    }
    res.setHeader("content-type", "text/plain");
    res.end(data);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "code-assist-upd-"));
  const cacheDir = path.join(tmp, "cache");
  const projDir = path.join(tmp, "proj");
  const pubFile = path.join(tmp, "pub.pem");
  try {
    fs.mkdirSync(projDir, { recursive: true });
    fs.writeFileSync(pubFile, kp.publicKey);
    fs.writeFileSync(
      path.join(projDir, "package.json"),
      JSON.stringify({ dependencies: { "demo-lib": "1.0.0", "extra-lib": "1.0.0" } }),
    );
    fs.writeFileSync(
      path.join(projDir, "package-lock.json"),
      JSON.stringify({
        packages: {
          "node_modules/demo-lib": { version: "1.0.0" },
          "node_modules/extra-lib": { version: "1.0.0" },
        },
      }),
    );

    const init = await runCli(
      [
        "init",
        "--url",
        `http://127.0.0.1:${port}/v2026.12.90`,
        "--release",
        "v2026.12.90",
        "--public-key",
        pubFile,
      ],
      projDir,
      { CODE_ASSIST_PACK_CACHE: cacheDir },
    );
    assert.equal(init.status, 0, init.stderr);

    const consumers = [
      {
        consumer: "",
        packageManager: "npm",
        dependencies: { "demo-lib": "1.0.0", "extra-lib": "1.0.0" },
      },
    ];

    // Unrelated pack changed in v2026.12.91 -> hasUpdate is false!
    const stUnrelated = await checkPackUpdates({
      root: projDir,
      consumers,
      publicKey: kp.publicKey,
      cacheDir,
      candidateRelease: "v2026.12.91",
    });
    assert.equal(stUnrelated.hasUpdate, false);
    assert.deepEqual(stUnrelated.updatedPacks, []);
    assert.deepEqual(stUnrelated.newPacks, []);

    // Used pack updated + newly supported dependency added in v2026.12.92 -> hasUpdate is true!
    const stChanged = await checkPackUpdates({
      root: projDir,
      consumers,
      publicKey: kp.publicKey,
      cacheDir,
      candidateRelease: "v2026.12.92",
    });
    assert.equal(stChanged.hasUpdate, true);
    assert.deepEqual(stChanged.updatedPacks, ["demo-lib"]);
    assert.deepEqual(stChanged.newPacks, ["extra-lib"]);

    // Interval scheduler check
    const now = Date.parse(stChanged.checkedAt);
    assert.equal(isPackUpdateDue(stChanged, 0, now + 10 * 3_600_000), false);
    assert.equal(isPackUpdateDue(stChanged, 3, now + 2 * 3_600_000), false);
    assert.equal(isPackUpdateDue(stChanged, 3, now + 3 * 3_600_000), true);
  } finally {
    server.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
