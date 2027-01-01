const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { loadPacks, loadPackEntries, packLocation, parsePack } = require("../.build/pack");
const { analyze } = require("../.build/engine");

function makeTemp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "assist-packs-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + "\n");
}

function samplePack(overrides = {}) {
  const dependency = overrides.dependency ?? "demo";
  return {
    format: 1,
    type: "framework",
    name: "demo",
    dependency,
    version: "1.2.0",
    requires: {},
    evidence: ["https://example.invalid/demo"],
    selectors: [
      {
        feature: "widget",
        kind: "jsx",
        names: ["default"],
        from: dependency,
        checks: [
          {
            fields: ["mode"],
            expect: "present",
            rule: {
              id: "DEMO-001",
              source: "https://example.invalid/demo#L1",
              fix: "Pass mode.",
            },
          },
        ],
      },
    ],
    ...overrides,
  };
}

test("loadPackEntries loads structured layout, merges releases, and ignores docs", (t) => {
  const root = makeTemp(t);
  const rel = "npm/demo/v1";
  writeJson(path.join(root, rel, "pack.json"), samplePack());
  writeJson(path.join(root, rel, "releases/1.1.0.json"), {
    version: "1.1.0",
    requires: {},
    rules: {
      "DEMO-001": {
        source: "https://example.invalid/demo@1.1.0#L1",
        contract: "https://example.invalid/demo@1.1.0/docs",
      },
    },
  });
  fs.mkdirSync(path.join(root, rel, "docs"), { recursive: true });
  fs.writeFileSync(path.join(root, rel, "docs/README.md"), "# Notes\n");

  const entries = loadPackEntries(root);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].dir, rel);
  assert.deepEqual(entries[0].files, [
    "npm/demo/v1/pack.json",
    "npm/demo/v1/releases/1.1.0.json",
  ]);
  assert.equal(entries[0].pack.verifiedReleases?.length, 1);
  assert.equal(entries[0].pack.verifiedReleases[0].version, "1.1.0");
  assert.equal(packLocation(entries[0].pack), rel);
});

test("loadPacks loads scoped packages and rejects invalid layout", (t) => {
  const ok = makeTemp(t);
  writeJson(
    path.join(ok, "npm/@scope/demo/v2/pack.json"),
    samplePack({ name: "scope-demo", dependency: "@scope/demo", version: "2.0.1" }),
  );
  // The public test reports of the packs repository are no packs.
  fs.mkdirSync(path.join(ok, "reports/projects"), { recursive: true });
  fs.writeFileSync(path.join(ok, "reports/report.md"), "# Test report\n");
  writeJson(path.join(ok, "docs", "metadata.json"), {});
  assert.equal(loadPacks(ok).length, 1);

  const badEco = makeTemp(t);
  writeJson(path.join(badEco, "pypi/demo/v1/pack.json"), samplePack());
  assert.throws(() => loadPacks(badEco), /Unsupported pack ecosystem/);

  const badLine = makeTemp(t);
  writeJson(
    path.join(badLine, "npm/demo/v2/pack.json"),
    samplePack({ version: "1.2.0" }),
  );
  assert.throws(() => loadPacks(badLine), /Pack path mismatch/);

  const badDep = makeTemp(t);
  writeJson(
    path.join(badDep, "npm/other/v1/pack.json"),
    samplePack({ dependency: "demo" }),
  );
  assert.throws(() => loadPacks(badDep), /Pack path mismatch/);

  const inlineRel = makeTemp(t);
  writeJson(
    path.join(inlineRel, "npm/demo/v1/pack.json"),
    samplePack({ verifiedReleases: [] }),
  );
  assert.throws(() => loadPacks(inlineRel), /Move verifiedReleases/);

  const badRelName = makeTemp(t);
  writeJson(path.join(badRelName, "npm/demo/v1/pack.json"), samplePack());
  writeJson(path.join(badRelName, "npm/demo/v1/releases/1.1.0.json"), {
    version: "1.0.0",
    requires: {},
    rules: {},
  });
  assert.throws(() => loadPacks(badRelName), /Release version mismatch/);

  const stray = makeTemp(t);
  writeJson(path.join(stray, "npm/demo/v1/pack.json"), samplePack());
  fs.writeFileSync(path.join(stray, "npm/demo/v1/extra.json"), "{}");
  assert.throws(() => loadPacks(stray), /Unexpected entry/);

  const dup = makeTemp(t);
  writeJson(path.join(dup, "npm/demo/v1/pack.json"), samplePack({ name: "same" }));
  writeJson(
    path.join(dup, "npm/demo/v2/pack.json"),
    samplePack({ name: "same", version: "2.0.0" }),
  );
  assert.throws(() => loadPacks(dup), /Duplicate pack name/);

  const sym = makeTemp(t);
  const outside = makeTemp(t);
  const realFile = path.join(outside, "outside.json");
  fs.writeFileSync(realFile, JSON.stringify(samplePack()));
  fs.mkdirSync(path.join(sym, "npm/demo/v1"), { recursive: true });
  fs.symlinkSync(realFile, path.join(sym, "npm/demo/v1/pack.json"));
  assert.throws(() => loadPacks(sym), /Invalid pack file/);
});

test("analyze selects a single best pack across multiple major lines", () => {
  const v1 = parsePack(
    samplePack({
      name: "demo-v1",
      version: "1.2.0",
      verifiedReleases: [
        {
          version: "1.1.0",
          requires: {},
          rules: {
            "DEMO-001": {
              source: "https://example.invalid/demo@1.1.0#L1",
              contract: "https://example.invalid/demo@1.1.0/docs",
            },
          },
        },
      ],
    }),
  );
  const v2 = parsePack(
    samplePack({
      name: "demo-v2",
      version: "2.0.0",
      requires: { "demo-runtime": "2.0.0" },
    }),
  );
  const packs = [v1, v2];
  const run = (version, withRuntime = false) =>
    analyze(
      {
        "package.json": JSON.stringify({
          dependencies: {
            demo: version,
            ...(withRuntime ? { "demo-runtime": "2.0.0" } : {}),
          },
        }),
        "package-lock.json": JSON.stringify({
          packages: {
            "node_modules/demo": { version },
            ...(withRuntime
              ? { "node_modules/demo-runtime": { version: "2.0.0" } }
              : {}),
          },
        }),
        "index.ts": "export const ok = 1;\n",
      },
      packs,
    );

  // Exact primary match on v1; missing companion for v2 does not emit a gap.
  const r12 = run("1.2.0");
  assert.deepEqual(r12.bindings.map((b) => b.pack), ["demo-v1"]);
  assert.deepEqual(r12.bindings[0].unverifiedRules, []);
  assert.equal(r12.unknown.length, 0);

  // Exact verifiedReleases match on v1.
  const r11 = run("1.1.0");
  assert.deepEqual(r11.bindings.map((b) => b.pack), ["demo-v1"]);
  assert.deepEqual(r11.bindings[0].unverifiedRules, []);

  // Same major advisory match on v1 even when v2 also resolves.
  const r15 = run("1.5.0", true);
  assert.deepEqual(r15.bindings.map((b) => b.pack), ["demo-v1"]);
  assert.deepEqual(r15.bindings[0].unverifiedRules, ["DEMO-001"]);

  // Exact primary match on v2 when runtime companion is present.
  const r20 = run("2.0.0", true);
  assert.deepEqual(r20.bindings.map((b) => b.pack), ["demo-v2"]);
  assert.deepEqual(r20.bindings[0].unverifiedRules, []);

  // Closest major fallback for newer and older unreviewed releases.
  const r30 = run("3.0.0", true);
  assert.deepEqual(r30.bindings.map((b) => b.pack), ["demo-v2"]);
  assert.deepEqual(r30.bindings[0].unverifiedRules, ["DEMO-001"]);

  const r09 = run("0.9.0", true);
  assert.deepEqual(r09.bindings.map((b) => b.pack), ["demo-v1"]);
  assert.deepEqual(r09.bindings[0].unverifiedRules, ["DEMO-001"]);
});

test("repository packs follow Option B layout with no duplicate names", () => {
  const entries = loadPackEntries("packs");
  const onDisk = fs
    .readdirSync("packs/npm", { recursive: true })
    .map((file) => file.split(path.sep).join("/"))
    .filter((file) => /^(?:@[^/]+\/)?[^/]+\/v\d+\/pack\.json$/.test(file));
  assert.deepEqual(
    entries.map((entry) => entry.dir + "/pack.json").sort(),
    onDisk.map((file) => "npm/" + file).sort(),
  );
  // Every entry lists its pack.json and the release files that sit next to it.
  // No test names a release file: a new release pin in code-assist-packs must
  // not require a change in this repository.
  for (const entry of entries) {
    const releaseDir = path.join("packs", entry.dir, "releases");
    const releaseFiles = fs.existsSync(releaseDir)
      ? fs
          .readdirSync(releaseDir)
          .filter((file) => file.endsWith(".json"))
          .map((file) => `${entry.dir}/releases/${file}`)
      : [];
    assert.deepEqual(
      [...entry.files].sort(),
      [`${entry.dir}/pack.json`, ...releaseFiles].sort(),
      entry.dir,
    );
  }
});

test("parsePack accepts framework, library, integration, and orm types", () => {
  for (const type of ["framework", "library", "integration", "orm"]) {
    assert.equal(parsePack(samplePack({ type })).type, type);
  }
  assert.throws(() => parsePack(samplePack({ type: "unknown" })));
});

test("loadPackEntries ignores code-assist-packs repository root metadata", (t) => {
  const root = makeTemp(t);
  writeJson(path.join(root, "npm/demo/v1/pack.json"), samplePack());
  fs.mkdirSync(path.join(root, ".git"), { recursive: true });
  fs.mkdirSync(path.join(root, ".github/workflows"), { recursive: true });
  fs.mkdirSync(path.join(root, "scripts"), { recursive: true });
  fs.writeFileSync(path.join(root, ".gitignore"), ".DS_Store\n");
  fs.writeFileSync(path.join(root, "LICENSE"), "MIT\n");
  fs.writeFileSync(path.join(root, "README.md"), "# packs\n");
  fs.writeFileSync(path.join(root, "index.json"), "{}\n");
  assert.equal(loadPackEntries(root).length, 1);
});
