const { test } = require("node:test");
const assert = require("node:assert/strict");
const { analyze, reconcile } = require("../.build/engine");
const { loadPacks } = require("../.build/pack");
const packs = loadPacks("packs");
const run = (files) => analyze(files, packs);
const manifest = (dependencies) => JSON.stringify({ dependencies });
const file = "pnpm-lock.yaml";
const web = {
  "package.json": manifest({ next: "^16" }),
  "app/page.tsx": "",
  "app/route.ts": "",
};
const lock = `lockfileVersion: '9.0'
importers:
  .:
    dependencies:
      next:
        specifier: ^16
        version: 16.5.2(react@19.2.0)
packages:
  next@16.5.2:
    resolution: {integrity: sha512-example}
snapshots:
  next@16.5.2(react@19.2.0):
    dependencies:
      react: 19.2.0
`;
const manager = `lockfileVersion: '9.0'
importers:
  .:
    configDependencies: {}
    packageManagerDependencies:
      pnpm: {specifier: 12.18.0, version: 12.18.0}
packages:
  pnpm@12.18.0: {}
snapshots:
  pnpm@12.18.0: {}
---
`;
test("pnpm v9 uses only the importer document and exact snapshot", () => {
  const boot =
    "lockfileVersion: '9.0'\npackageManagerDependencies: {}\npackages: {}\nsnapshots: {}\n---\n";
  for (const text of [lock, boot + lock, manager + lock]) {
    const view = run({ ...web, [file]: text });
    assert.deepEqual(
      view.findings.map((f) => [f.rule, !!f.advisory]),
      [["NEXT-APP-001", false]],
    );
  }
  for (const text of [
    manager.replace("configDependencies: {}", "dependencies: {}") + lock,
    lock.replace("dependencies:", "devDependencies:"),
    lock.replaceAll("(react@19.2.0)", "(react@19.2.0(broken))"),
    lock.replace("^16", "^16.0"),
    lock.replace("9.0", "8.0"),
    lock.replace("  .:", "  other:"),
    lock.replace("packages:", "unused:"),
    lock.replace("snapshots:", "unused:"),
    lock.replace("react@19.2.0", "react@18.0.0"),
    lock.replace("react: 19.2.0", "react: 18.0.0"),
    lock.replaceAll("16.5.2", "15.0.0"),
    lock.replace("version: 16", "version: link:16"),
    lock + "---\n" + lock,
    lock + "importers: {}\n",
    "[",
    boot.replace("packages: {}", "packages: {next@16.5.2: {}}") +
      lock.replace("packages:", "unused:"),
  ]) {
    const view = run({ ...web, [file]: text });
    assert.deepEqual(view.bindings, [], text);
    assert.ok(view.unknown.length);
  }
  const mixed = run({
    ...web,
    [file]: lock,
    "package-lock.json":
      '{"packages":{"node_modules/next":{"version":"16.5.2"}}}',
  });
  assert.deepEqual(mixed.bindings, []);
});
test("a workspace lock must agree with the manager at both ends", () => {
  const child = Object.fromEntries(
    Object.entries(web).map(([key, text]) => ["apps/web/" + key, text]),
  );
  const workspace = (packageManager) =>
    JSON.stringify({ workspaces: ["apps/*"], packageManager });
  const npm = {
    "package-lock.json": JSON.stringify({
      packages: {
        "apps/web": JSON.parse(web["package.json"]),
        "node_modules/next": { version: "16.5.2" },
      },
    }),
  };
  const pnpm = { [file]: lock.replace("  .:", "  apps/web:") };
  for (const [records, expected, other] of [
    [npm, "npm@11.0.0", "pnpm@10.14.0"],
    [pnpm, "pnpm@10.14.0", "npm@11.0.0"],
  ]) {
    const files = { ...child, ...records, "package.json": workspace(expected) };
    const valid = run(files);
    assert.equal(valid.findings[0].rule, "NEXT-APP-001");
    assert.ok(!valid.findings[0].advisory);
    for (const conflict of [
      { "package.json": workspace(other) },
      {
        "apps/web/package.json": JSON.stringify({
          ...JSON.parse(web["package.json"]),
          packageManager: other,
        }),
      },
    ]) {
      const unresolved = run({ ...files, ...conflict });
      assert.deepEqual(unresolved.bindings, []);
      assert.deepEqual(unresolved.findings, []);
      assert.ok(unresolved.unknown.some((g) => g.consumer === "apps/web"));
    }
  }
  const independent = run({
    ...child,
    ...npm,
    "package.json": workspace("npm@11.0.0"),
    ["apps/web/" + file]: lock.replaceAll("16.5.2", "16.3.5"),
  });
  assert.equal(independent.findings[0].version, "16.3.5");
  assert.ok(!independent.findings[0].advisory);
});

test("workspace importers isolate releases and never fall through a stale local lock", () => {
  const files = {
    [file]: lock
      .replace(
        "  .:",
        `  apps/b:
    dependencies:
      next: {specifier: ^16, version: 16.3.5}
  apps/a:`,
      )
      .replace("packages:", "packages:\n  next@16.3.5: {}")
      .replace("snapshots:", "snapshots:\n  next@16.3.5: {}"),
  };
  for (const id of ["a", "b", "c"])
    for (const [name, value] of Object.entries(web))
      files["apps/" + id + "/" + name] = value;
  files[file] =
    manager + files[file].replace("importers:", "importers:\n  .: {}");
  const view = run(files);
  assert.deepEqual(
    view.findings.map((f) => [f.consumer, f.version, !!f.advisory]).sort(),
    [
      ["apps/a", "16.5.2", false],
      ["apps/b", "16.3.5", false],
    ],
  );
  assert.ok(view.unknown.some((g) => g.consumer === "apps/c"));
  const lost = run({ ...files, ["apps/a/" + file]: "{}" });
  assert.deepEqual(
    lost.bindings.map((b) => b.consumer),
    ["apps/b"],
  );
  assert.equal(
    reconcile(
      view,
      lost,
      view.findings.filter((f) => !f.advisory),
      true,
    ).hidden,
    1,
  );
});
test("Nest peer-qualified snapshots must agree with the consuming common instance", () => {
  const text = `lockfileVersion: '9.0'
importers:
  .:
    dependencies:
      '@nestjs/core': {specifier: ^12, version: '12.7.2(@nestjs/common@12.7.2(rxjs@7.8.2))'}
      '@nestjs/common': {specifier: ^12, version: '12.7.2(rxjs@7.8.2)'}
packages:
  '@nestjs/core@12.7.2': {}
  '@nestjs/common@12.7.2': {}
snapshots:
  '@nestjs/core@12.7.2(@nestjs/common@12.7.2(rxjs@7.8.2))':
    dependencies:
      '@nestjs/common': 12.7.2(rxjs@7.8.2)
  '@nestjs/common@12.7.2(rxjs@7.8.2)': {}
`;
  const scan = (yaml, source) =>
    run({
      [file]: yaml,
      "package.json": manifest({
        "@nestjs/core": "^12",
        "@nestjs/common": "^12",
      }),
      "app.ts":
        source ??
        "import {StandardSchemaValidationPipe} from '@nestjs/common'; new StandardSchemaValidationPipe({exceptionFactory:true})",
    });
  assert.equal(
    scan(text).bindings.find((b) => b.pack === "nestjs").rules.length,
    53,
  );
  assert.equal(
    scan(text.replaceAll("12.7.2", "12.6.3")).bindings.find(
      (b) => b.pack === "nestjs",
    ).unverifiedRules.length,
    7,
  );
  const cyclic = text
    .replaceAll(
      "(@nestjs/common@12.7.2(rxjs@7.8.2))",
      "(@nestjs/common@12.7.2(rxjs@7.8.2))(@nestjs/platform-express@12.7.2)",
    )
    .replace(
      "    dependencies:\n      '@nestjs/core'",
      "    dependencies:\n      '@nestjs/platform-express': {specifier: ^12, version: '12.7.2(@nestjs/core@12.7.2)'}\n      '@nestjs/core'",
    )
    .replace(
      "      '@nestjs/common': 12.7.2",
      "      '@nestjs/platform-express': 12.7.2(@nestjs/core@12.7.2)\n      '@nestjs/common': 12.7.2",
    );
  assert.equal(
    scan(cyclic).bindings.find((b) => b.pack === "nestjs").unverifiedRules
      .length,
    0,
  );
  const older = cyclic.replaceAll("12.7.2", "12.6.3");
  const app = (providers) => `import {Module,Inject} from '@nestjs/common'
      import {NestFactory} from '@nestjs/core'
      class Reader{constructor(@Inject('port') port){}}
      @Module({providers:[Reader,${providers}]}) class App{}
      NestFactory.createApplicationContext(App)`;
  const valid = scan(older, app("{provide:'port',useValue:1}"));
  const missing = scan(older, app(""));
  assert.equal(
    missing.bindings.find((b) => b.pack === "nestjs").unverifiedRules.length,
    7,
  );
  assert.deepEqual(
    reconcile(valid, missing).diff.added.map((f) => f.rule),
    ["NEST-DI-006"],
  );
  for (const broken of [
    cyclic.replace(
      "12.7.2(@nestjs/core@12.7.2)",
      "12.7.2(@nestjs/core@12.6.3)",
    ),
    cyclic.replaceAll(
      "(@nestjs/platform-express@12.7.2)",
      "(@nestjs/platform-express@12.6.3)",
    ),
    cyclic.replaceAll(
      "(@nestjs/platform-express@12.7.2)",
      "(@nestjs/platform-express@12.7.2(@nestjs/core@12.6.3))",
    ),
    cyclic.replace(
      "      '@nestjs/platform-express': 12.7.2(@nestjs/core@12.7.2)\n",
      "",
    ),

    text
      .replaceAll("(@nestjs/common@12.7.2", "(@nestjs/common@12.6.3")
      .replace("common': 12.7.2", "common': 12.6.3"),
    text
      .replaceAll("(@nestjs/common@12.7.2(rxjs@7.8.2))", "")
      .replace("common': 12.7.2", "common': 12.6.3"),
    text.replace("common': 12.7.2", "common': 12.6.3"),
  ]) {
    assert.ok(!scan(broken).bindings.some((b) => b.pack === "nestjs"));
  }
});
