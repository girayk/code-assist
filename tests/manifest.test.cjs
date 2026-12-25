const { test } = require("node:test");
const assert = require("node:assert/strict");
const { analyze } = require("../.build/engine");
const { loadPacks, parsePack } = require("../.build/pack");
const packs = loadPacks("packs");
const deps = {
  "@nestjs/cli": "12.0.15",
  next: "16.5.2",
  typescript: "6.0.3",
  vitest: "4.0.0",
};
function run(scripts, doc = {}, overrides = {}) {
  return analyze(
    {
      "package.json": JSON.stringify({ scripts, devDependencies: deps }),
      "package-lock.json": JSON.stringify({
        packages: Object.fromEntries(
          Object.entries({ ...deps, ...overrides }).map(([k, version]) => [
            "node_modules/" + k,
            { version },
          ]),
        ),
      }),
      "nest-cli.json": JSON.stringify(doc),
      "app/page.tsx": "export default function Page(){}",
    },
    packs,
  );
}
test("manifest evidence keeps tool versions scoped and strips script arguments", () => {
  const r = run({
    build: "next build --flag NEVER_PERSIST",
    other: "echo next build",
  });
  const hits = (k) => r.map.filter((x) => x.key === k);
  assert.equal(hits("build").length, 1);
  assert.equal(hits("testing")[0].facts.version, "4.0.0");
  assert.deepEqual(hits("runtimeCompatibility")[0].facts, {
    version: "6.0.3",
    matchingFiles: true,
  });
  assert.doesNotMatch(JSON.stringify(r), /NEVER_PERSIST/);
  assert.ok(
    !run({ x: "npx next build" }, {}, { typescript: "0.0.1" }).map.some((x) =>
      ["runtimeCompatibility", "build"].includes(x.key),
    ),
  );
});
test("CLI project hints preserve independent overrides and never prescribe a layout", () => {
  const doc = {
    projects: {
      client: { entryFile: "NEVER_PERSIST", unknown: 1 },
      server: { sourceRoot: "src", generateOptions: { spec: false } },
    },
  };
  const r = run({}, doc);
  const rows = r.map.filter(
    (x) => x.key === "cliProject" && x.status === "member",
  );
  assert.deepEqual(rows.map((x) => x.detail).sort(), ["client", "server"]);
  assert.deepEqual(rows.find((x) => x.detail === "server").facts.fields, [
    "sourceRoot",
    "generateOptions",
  ]);
  assert.equal(r.findings.length, 0);
  assert.doesNotMatch(JSON.stringify(r), /NEVER_PERSIST/);
  assert.equal(
    run({}, doc, { "@nestjs/cli": "1.0.0" }).map.filter(
      (x) => x.key === "cliProject",
    ).length,
    0,
  );
  const p = packs.find((x) => x.name === "nest-cli");
  for (const file of ["../secrets.json", ".env.json", "*.json", "a/b.json"]) {
    assert.throws(() =>
      parsePack({
        ...p,
        manifest: { document: { ...p.manifest.document, file } },
      }),
    );
  }
});
function project(build, config, ts = "5.1.0", file = "app/page.tsx") {
  const dependencies = { next: "16.5.2", typescript: "*" };
  return analyze(
    {
      "package.json": JSON.stringify({ scripts: { build }, dependencies }),
      "package-lock.json": JSON.stringify({
        packages: {
          "node_modules/next": { version: dependencies.next },
          "node_modules/typescript": { version: ts },
        },
      }),
      "next.config.ts": "export default " + config,
      [file]: "export default function Page(){}",
    },
    packs,
  );
}
test("default builds pair with resolved configuration only in the same consumer", () => {
  const conf = "{webpack(c){return c}}";
  const report = project("next build", conf);
  assert.deepEqual(
    report.findings.map((x) => x.rule),
    ["NEXT-BUILD-001"],
  );
  for (const cmd of [
    "next build --webpack",
    "next build --turbopack",
    "next build --flag SECRET",
    "npx next build",
    "next build && echo SECRET",
  ]) {
    const r = project(cmd, conf);
    assert.deepEqual(r.findings, []);
    assert.doesNotMatch(JSON.stringify(r), /SECRET/);
  }
  for (const cfg of [
    "wrapper(options)",
    "{webpack:undefined}",
    "{webpack:c=>c,turbopack:{}}",
    "{webpack:c=>c,...unknown}",
  ])
    assert.deepEqual(project("next build", cfg).findings, []);
});
test("minimum versions require a locked stable version and an active typed route", () => {
  for (const version of ["4.9.5", "5.0.4"])
    assert.deepEqual(
      project("next build", "{}", version).findings.map((x) => x.rule),
      ["NEXT-MIG-001"],
    );
  for (const version of ["5.1.0", "5.10.1", "6.0.0", "5.0.0-beta", undefined])
    assert.deepEqual(project("next build", "{}", version).findings, []);
  for (const [cfg, path] of [
    ["{}", "app/page.jsx"],
    ["{}", "app/_hidden/page.tsx"],
    ["{}", "test.ts"],
    ["{pageExtensions:['js']}", "app/page.tsx"],
  ])
    assert.deepEqual(project("next build", cfg, "5.0.1", path).findings, []);
});
test("CLI generator and runner configuration stay distinct from executed tools", () => {
  const r = run(
    { tests: "vitest run" },
    {
      generateOptions: { spec: false },
      projects: {
        app: {
          generateOptions: { flat: true },
          compilerOptions: { builder: "PRIVATE" },
        },
      },
    },
  );
  const get = (name, status) =>
    r.map.find((m) => m.key === name && m.status === status).facts;
  assert.equal(get("testing", "script").declaredRunner, true);
  assert.deepEqual(get("cliProject", "document").settings, [
    "generateOptions.spec=false",
  ]);
  assert.deepEqual(get("cliProject", "member").settings, [
    "generateOptions.flat=true",
    "compilerOptions.builder=string",
  ]);
  assert.doesNotMatch(JSON.stringify(r), /PRIVATE/);
});
