"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");

const { analyze, compare } = require("../.build/engine");
const { parsePack } = require("../.build/pack");

function basePkg(deps = { "demo-lib": "1.0.0" }) {
  const packages = {
    "": { dependencies: deps },
  };
  for (const [name, version] of Object.entries(deps)) {
    packages[`node_modules/${name}`] = { version };
  }
  return {
    "package.json": JSON.stringify({ name: "app", dependencies: deps }),
    "package-lock.json": JSON.stringify({ lockfileVersion: 3, packages }),
  };
}

test("selector notIn and when filters scope rules by file globs and consumer dependencies", () => {
  const pack = parsePack({
    format: 1,
    type: "library",
    name: "demo-lib",
    dependency: "demo-lib",
    version: "1.0.0",
    requires: {},
    evidence: ["https://example.com/docs/demo-lib"],
    selectors: [
      {
        feature: "legacy-call",
        kind: "call",
        from: "demo-lib",
        names: ["legacyCall"],
        notIn: ["**/*.spec.ts", "**/migrations/**"],
        when: {
          files: ["src/**"],
          dependencies: ["extra-flag"],
        },
        prohibit: {
          id: "DEMO-NOTIN-001",
          source: "https://example.com/docs/legacy",
          fix: "Use modernCall() in src/ production files.",
        },
      },
      {
        feature: "fallback-only",
        kind: "call",
        from: "demo-lib",
        names: ["fallbackOnly"],
        when: {
          missingDependencies: ["opt-adapter"],
        },
        prohibit: {
          id: "DEMO-MISSING-DEP-001",
          source: "https://example.com/docs/fallback",
          fix: "Install opt-adapter or remove fallbackOnly().",
        },
      },
    ],
  });

  // Excluded by notIn (spec & migrations) and outside when.files (scripts/) -> 0 findings
  const skippedFiles = {
    ...basePkg({ "demo-lib": "1.0.0", "extra-flag": "1.0.0", "opt-adapter": "1.0.0" }),
    "src/app.spec.ts": 'import { legacyCall, fallbackOnly } from "demo-lib"; legacyCall(); fallbackOnly();\n',
    "src/migrations/001.ts": 'import { legacyCall } from "demo-lib"; legacyCall();\n',
    "scripts/tool.ts": 'import { legacyCall } from "demo-lib"; legacyCall();\n',
  };
  assert.equal(analyze(skippedFiles, [pack]).findings.length, 0);

  // Missing required when.dependencies ("extra-flag") -> DEMO-NOTIN-001 does not fire; missingDependencies DOES fire
  const withoutFlag = {
    ...basePkg({ "demo-lib": "1.0.0" }),
    "src/service.ts": 'import { legacyCall, fallbackOnly } from "demo-lib"; legacyCall(); fallbackOnly();\n',
  };
  const r1 = analyze(withoutFlag, [pack]);
  assert.deepEqual(
    r1.findings.map((f) => f.rule),
    ["DEMO-MISSING-DEP-001"],
  );

  // Production src/ file WITH extra-flag -> DEMO-NOTIN-001 fires!
  const withFlag = {
    ...basePkg({ "demo-lib": "1.0.0", "extra-flag": "1.0.0", "opt-adapter": "1.0.0" }),
    "src/service.ts": 'import { legacyCall } from "demo-lib"; legacyCall();\n',
  };
  const r2 = analyze(withFlag, [pack]);
  assert.deepEqual(
    r2.findings.map((f) => f.rule),
    ["DEMO-NOTIN-001"],
  );
});

test("ignoredChecks verifies .gitignore coverage for non-code files and respects whenFiles and ancestor .gitignore", () => {
  const pack = parsePack({
    format: 1,
    type: "library",
    name: "demo-lib",
    dependency: "demo-lib",
    version: "1.0.0",
    requires: {},
    ignoredChecks: [
      {
        patterns: [".env", ".env.local", "dist/"],
        rule: {
          id: "DEMO-IGN-001",
          source: "https://example.com/docs/gitignore",
          fix: "Add .env, .env.local, and dist/ to .gitignore.",
        },
      },
      {
        patterns: ["*.pem"],
        whenFiles: ["certs/**"],
        rule: {
          id: "DEMO-IGN-002",
          source: "https://example.com/docs/certs",
          fix: "Ignore *.pem files in .gitignore.",
        },
      },
    ],
  });

  // Missing .gitignore -> DEMO-IGN-001 fires, DEMO-IGN-002 inapplicable (no certs/)
  const missingIgnore = {
    ...basePkg(),
    "src/index.ts": "export const ok = 1;\n",
  };
  const rMissing = analyze(missingIgnore, [pack]);
  assert.deepEqual(
    rMissing.findings.map((f) => f.rule),
    ["DEMO-IGN-001"],
  );

  // Complete .gitignore -> 0 findings
  const covered = {
    ...missingIgnore,
    ".gitignore": ".env\n.env.*\ndist/\n",
  };
  assert.equal(analyze(covered, [pack]).findings.length, 0);

  // Ancestor .gitignore in monorepo covers child consumer
  const monorepo = {
    "package.json": JSON.stringify({ name: "root", private: true }),
    ".gitignore": ".env\n.env.local\ndist/\n",
    "apps/api/package.json": JSON.stringify({
      name: "api",
      dependencies: { "demo-lib": "1.0.0" },
    }),
    "apps/api/package-lock.json": JSON.stringify({
      lockfileVersion: 3,
      packages: {
        "": { dependencies: { "demo-lib": "1.0.0" } },
        "node_modules/demo-lib": { version: "1.0.0" },
      },
    }),
    "apps/api/src/main.ts": "export const x = 1;\n",
  };
  assert.equal(analyze(monorepo, [pack]).findings.length, 0);
});

test("declarations kind=listed verifies barrel imports and jsonArray listings, keeping dynamic imports unknown", () => {
  const pack = parsePack({
    format: 1,
    type: "library",
    name: "demo-lib",
    dependency: "demo-lib",
    version: "1.0.0",
    requires: {},
    declarations: [
      {
        kind: "listed",
        match: ["src/entities/*.entity.ts"],
        notIn: ["**/*.spec.ts"],
        registryFile: "src/entities/index.ts",
        mode: "barrel",
        rule: {
          id: "DEMO-LIST-001",
          source: "https://example.com/docs/entities-barrel",
          fix: "Re-export every entity file from src/entities/index.ts.",
        },
      },
      {
        kind: "listed",
        match: ["dist/entry.js"],
        registryFile: "package.json",
        mode: "jsonArray",
        jsonField: "files",
        rule: {
          id: "DEMO-LIST-002",
          source: "https://example.com/docs/pkg-files",
          fix: "Include dist in package.json files.",
        },
      },
    ],
  });

  // Working: User listed in barrel + dist listed in package.json files
  const validFiles = {
    ...basePkg(),
    "package.json": JSON.stringify({
      name: "app",
      dependencies: { "demo-lib": "1.0.0" },
      files: ["dist"],
    }),
    "src/entities/user.entity.ts": "export class User {}\n",
    "src/entities/index.ts": 'export * from "./user.entity";\n',
    "dist/entry.js": "export const ok = true;\n",
  };
  const rBefore = analyze(validFiles, [pack]);
  assert.equal(rBefore.findings.length, 0);

  // Violation: new invoice.entity.ts not re-exported in index.ts
  const missingEntity = {
    ...validFiles,
    "src/entities/invoice.entity.ts": "export class Invoice {}\n",
  };
  const rAfter = analyze(missingEntity, [pack]);
  const diff = compare(rBefore, rAfter);
  assert.equal(diff.added.length, 1);
  assert.equal(diff.added[0].rule, "DEMO-LIST-001");
  assert.equal(diff.added[0].file, "src/entities/invoice.entity.ts");

  // Unresolved dynamic import in barrel -> unknown gap, not false violation
  const dynamicBarrel = {
    ...missingEntity,
    "src/entities/index.ts": 'export * from "./user.entity";\nexport const load = (p: string) => import(p);\n',
  };
  const rDyn = analyze(dynamicBarrel, [pack]);
  assert.equal(rDyn.findings.length, 0);
  assert.ok(rDyn.unknown.some((g) => /Dynamic import/.test(g.reason)));
});

test("declarations kind=declared checks memberPrefixes against declaration files and flags dynamic keys as unknown", () => {
  const pack = parsePack({
    format: 1,
    type: "library",
    name: "demo-lib",
    dependency: "demo-lib",
    version: "1.0.0",
    requires: {},
    declarations: [
      {
        kind: "declared",
        memberPrefixes: ["import.meta.env", "process.env"],
        keyPattern: "^APP_",
        excludeKeys: ["APP_BUILT_IN"],
        notIn: ["**/*.spec.ts"],
        declaredIn: ["src/env.d.ts", "env.template"],
        rule: {
          id: "DEMO-DECL-001",
          source: "https://example.com/docs/env-declarations",
          fix: "Declare every APP_* environment variable in src/env.d.ts or env.template.",
        },
      },
    ],
  });

  // Working: APP_URL declared in env.d.ts, APP_TOKEN in env.template, APP_BUILT_IN excluded, OTHER ignored by keyPattern
  const validFiles = {
    ...basePkg(),
    "src/env.d.ts": "interface Env { readonly APP_URL: string; }\n",
    "env.template": "# template\nAPP_TOKEN=changeme\n",
    "src/client.ts": [
      "export const a = import.meta.env.APP_URL;",
      "export const b = process.env.APP_TOKEN;",
      "export const c = process.env.APP_BUILT_IN;",
      "export const d = process.env.NODE_ENV;",
    ].join("\n"),
  };
  assert.equal(analyze(validFiles, [pack]).findings.length, 0);

  // Violation: undeclared APP_SECRET referenced via dot and bracket literal
  const badFiles = {
    ...validFiles,
    "src/client.ts": [
      "export const a = import.meta.env.APP_URL;",
      "export const bad1 = import.meta.env.APP_SECRET;",
      'export const bad2 = process.env["APP_MISSING"];',
    ].join("\n"),
  };
  const rBad = analyze(badFiles, [pack]);
  assert.equal(rBad.findings.length, 2);
  assert.ok(rBad.findings.every((f) => f.rule === "DEMO-DECL-001"));

  // Dynamic bracket access -> gap (unknown), zero false positives
  const dynFiles = {
    ...validFiles,
    "src/client.ts": "export function read(k: string) { return process.env[k]; }\n",
  };
  const rDyn = analyze(dynFiles, [pack]);
  assert.equal(rDyn.findings.length, 0);
  assert.ok(rDyn.unknown.some((g) => /Dynamic key access/.test(g.reason)));
});
