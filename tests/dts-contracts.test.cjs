const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { parsePack } = require("../.build/pack");
const {
  analyze,
  buildProjectMap,
  checkDtsContracts,
  diffDtsFindings,
} = require("../.build/engine");
const { parsePolicy } = require("../.build/policy");
const { evaluateStandards } = require("../.build/standards");

const cli = path.resolve(__dirname, "../plugins/claude/dist/cli.cjs");

const dtsPack = parsePack({
  format: 1,
  type: "framework",
  name: "sample-fw",
  dependency: "sample-fw",
  version: "1.0.0",
  requires: {},
  evidence: ["https://example.com/fw"],
  dtsContracts: {
    packages: ["sample-fw"],
    rule: {
      id: "SAMPLE-DTS-001",
      source: "https://example.com/fw#hooks",
      requirement:
        "Classes implementing declared interfaces must implement all required methods.",
      fix: "Implement the missing method(s) declared in the interface .d.ts.",
    },
  },
});

const virtualDts = {
  "node_modules/sample-fw/package.json": JSON.stringify({
    name: "sample-fw",
    exports: { ".": { types: "./dist/index.d.ts" } },
  }),
  "node_modules/sample-fw/dist/index.d.ts": `export * from './hooks';`,
  "node_modules/sample-fw/dist/hooks.d.ts": `
    export interface BaseHook {
      onInit(): void;
    }
    export interface ExtendedHook extends BaseHook {
      onReady(): Promise<void>;
      onOptional?(): void;
    }
    export interface EmptyMarker {}
  `,
};

test("pack dtsContracts validates implemented .d.ts methods, re-exports, inheritance, abstract, and external bases", () => {
  const r = analyze(
    {
      "package.json": '{"dependencies":{"sample-fw":"1.0.0"}}',
      "package-lock.json":
        '{"packages":{"node_modules/sample-fw":{"version":"1.0.0"}}}',
      "main.ts": `
        import type { BaseHook, ExtendedHook, EmptyMarker } from 'sample-fw';
        import { ExternalBase } from 'other-pkg';

        export class Good implements ExtendedHook {
          onInit() {}
          async onReady() {}
        }
        export class MissingBoth implements ExtendedHook {}
        export class LocalParent {
          onInit() {}
        }
        export class InheritedGood extends LocalParent implements BaseHook {}
        export abstract class AbstractSkip implements BaseHook {}
        export class ExternalSub extends ExternalBase implements BaseHook {}
        export class MarkerOnly implements EmptyMarker {}
      `,
    },
    [dtsPack],
    { dtsFiles: virtualDts },
  );

  assert.equal(r.findings.length, 1);
  assert.equal(r.findings[0].rule, "SAMPLE-DTS-001");
  assert.match(r.findings[0].message, /MissingBoth.*onInit, onReady/);
  assert.ok(
    r.unknown.some((g) => /ExternalSub/.test(g.reason)),
    "External base class must remain unknown",
  );
  assert.ok(
    r.evaluations.some((e) => e.outcome === "inapplicable"),
    "Abstract class and marker interface should be inapplicable",
  );
});

test("policy dtsContracts catches missing methods and excludes .d.ts interface methods from naming/vocabulary", () => {
  const files = {
    "package.json": '{"name":"demo"}',
    "src/worker.service.ts": `
      import type { CustomSdkHook } from '@acme/sdk';
      export class WorkerService implements CustomSdkHook {
        beforeSync(): void {}
        insertBad(): void {}
      }
      export class BrokenService implements CustomSdkHook {}
    `,
  };
  const sdkDts = {
    "node_modules/@acme/sdk/package.json": JSON.stringify({
      name: "@acme/sdk",
      types: "index.d.ts",
    }),
    "node_modules/@acme/sdk/index.d.ts": `
      export interface CustomSdkHook {
        beforeSync(): void;
        afterSync?(): void;
      }
    `,
  };
  const policy = parsePolicy({
    version: 1,
    standards: { naming: "deny", vocabulary: "deny", dtsContracts: "deny" },
    vocabulary: { nouns: ["worker"] },
    scope: { naming: ["service"], vocabulary: ["service"] },
  });
  const dtsRes = checkDtsContracts(files, policy, { virtualFiles: sdkDts });
  assert.equal(dtsRes.findings.length, 1);
  assert.equal(dtsRes.findings[0].rule, "POLICY-DTS-001");
  assert.equal(dtsRes.findings[0].container, "BrokenService");
  assert.deepEqual(dtsRes.findings[0].missing, ["beforeSync"]);
  assert.deepEqual(dtsRes.excludedMethods["src/worker.service.ts#WorkerService"], [
    "afterSync",
    "beforeSync",
  ]);

  // beforeSync is excluded automatically from naming & vocabulary; insertBad is still caught
  const map = buildProjectMap(files);
  const stdFindings = evaluateStandards(
    map.records,
    policy,
    dtsRes.excludedMethods,
  );
  assert.ok(!stdFindings.some((f) => f.name === "beforeSync"));
  assert.ok(stdFindings.some((f) => f.name === "insertBad" && f.rule === "POLICY-NAMING-001"));

  // diffDtsFindings ignores unchanged line-shifted findings
  const shifted = [{ ...dtsRes.findings[0], line: 99 }];
  assert.deepEqual(diffDtsFindings(dtsRes.findings, shifted), []);
});

test("CLI check reads real node_modules/@types .d.ts contracts from disk", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "code-assist-dts-disk-"));
  try {
    fs.mkdirSync(path.join(dir, ".code-assist"), { recursive: true });
    fs.mkdirSync(path.join(dir, "src"), { recursive: true });
    fs.mkdirSync(path.join(dir, "node_modules", "@types", "acme-plugin"), {
      recursive: true,
    });
    fs.writeFileSync(
      path.join(dir, ".code-assist", "config.json"),
      JSON.stringify({ enabled: true, documentation: false }),
    );
    fs.writeFileSync(
      path.join(dir, ".code-assist", "policy.json"),
      JSON.stringify({
        version: 1,
        standards: { dtsContracts: "deny" },
      }),
    );
    fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "demo" }));
    fs.writeFileSync(
      path.join(dir, "node_modules", "@types", "acme-plugin", "index.d.ts"),
      "export interface PluginLifecycle { onStart(): void; }\n",
    );
    fs.writeFileSync(
      path.join(dir, "src", "my.plugin.ts"),
      `import type { PluginLifecycle } from 'acme-plugin';
export class MyPlugin implements PluginLifecycle {}\n`,
    );

    const res = spawnSync(process.execPath, [cli, "check"], {
      cwd: dir,
      encoding: "utf8",
    });
    assert.equal(res.status, 1, res.stderr);
    const json = JSON.parse(res.stdout);
    assert.equal(json.policyFindings.length, 1);
    assert.equal(json.policyFindings[0].rule, "POLICY-DTS-001");
    assert.deepEqual(json.policyFindings[0].missing, ["onStart"]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
