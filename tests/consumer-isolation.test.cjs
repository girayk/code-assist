const { test } = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { analyze, compare } = require("../.build/engine");
const { loadPacks } = require("../.build/pack");
const { snapshot, staged } = require("../.build/workspace");

const packs = loadPacks("packs");
const manifest = (dependencies) => JSON.stringify({ dependencies });
const lock = (packages) => JSON.stringify({ lockfileVersion: 3, packages });
const pin = { version: "16.5.2" };
const baseline = {
  "package.json": manifest({ next: "^16.5.0" }),
  "package-lock.json": lock({ "node_modules/next": pin }),
};
const conflict = {
  "app/page.tsx": "export default function Page() { return null; }",
  "app/route.ts": "export function GET() { return new Response(null); }",
};

test("a hoisted release requires a matching lock row for the consumer", () => {
  const request = "^16.5.0";
  const files = {
    ...baseline,
    "apps/web/package.json": manifest({ next: request }),
    "apps/web/app/page.tsx": conflict["app/page.tsx"],
    "apps/web/app/route.ts": conflict["app/route.ts"],
  };
  const run = (row) =>
    analyze(
      {
        ...files,
        "package-lock.json": lock({
          "node_modules/next": pin,
          ...(row ? { "apps/web": { dependencies: { next: row } } } : {}),
        }),
      },
      packs,
      { required: ["nextjs"] },
    );
  for (const row of [undefined, "^15.0.0"]) {
    const report = run(row);
    assert.deepEqual(
      report.bindings.map((x) => x.consumer),
      [""],
    );
    assert.deepEqual(report.findings, []);
    assert.ok(
      report.unknown.some(
        (x) => x.consumer === "apps/web" && x.pack === "nextjs",
      ),
    );
  }
  assert.deepEqual(
    run(request).findings.map((x) => [x.consumer, x.rule]),
    [["apps/web", "NEXT-APP-001"]],
  );
});

test("a lock row cannot prove an incompatible range or non-release request", () => {
  for (const request of ["^17", ">=15 <16.5", "file:./next", "npm:fork@^16"]) {
    const report = analyze(
      {
        ...conflict,
        "package.json": manifest({ next: request }),
        "package-lock.json": lock({
          "": { dependencies: { next: request } },
          "node_modules/next": pin,
        }),
      },
      packs,
    );
    assert.deepEqual(report.bindings, [], request);
    assert.deepEqual(report.findings, [], request);
    assert.deepEqual(
      report.unknown.map((x) => x.pack),
      ["nextjs"],
      request,
    );
  }
});

test("an unresolved release in one pack leaves another pack's findings comparable", () => {
  const files = {
    ...baseline,
    "package.json": manifest({
      next: "^16.5.0",
      "@nestjs/core": "^11",
    }),
    "package-lock.json": lock({
      "node_modules/next": pin,
      "node_modules/@nestjs/core": { version: "11.0.0" },
    }),
    "app/page.tsx": conflict["app/page.tsx"],
  };
  const before = analyze(files, packs);
  const after = analyze({ ...files, ...conflict }, packs);
  assert.deepEqual(
    before.unknown.map((x) => x.pack),
    ["nestjs"],
  );
  const diff = compare(before, after);
  assert.deepEqual(
    diff.added.map((x) => x.rule),
    ["NEXT-APP-001"],
  );
  assert.deepEqual(diff.uncertain, []);
  assert.throws(
    () => analyze(files, packs, { required: ["nestjs"] }),
    /No verified binding for required pack nestjs/,
  );
});

test("a sibling consumer can provide a value with its own advisory scan", () => {
  const files = {
    ...baseline,
    "package-lock.json": lock({
      "node_modules/next": pin,
      legacy: { dependencies: { next: "^15" } },
      "legacy/node_modules/next": { version: "15.0.0" },
    }),
    "legacy/package.json": manifest({ next: "^15" }),
    "legacy/shared.tsx": `
        import Link from 'next/link';
        export const extensions = ['custom.ts'];
        export const oldLink = <Link />;
      `,
    "next.config.ts": `
        import { extensions } from './legacy/shared';
        export default { pageExtensions: extensions };
      `,
    "app/page.custom.ts": conflict["app/page.tsx"],
    "app/route.custom.ts": conflict["app/route.ts"],
  };
  const report = analyze(files, packs);
  assert.deepEqual(
    report.findings.map((x) => [x.consumer, x.rule, !!x.advisory]).sort(),
    [
      ["", "NEXT-APP-001", false],
      ["legacy", "NEXT-LINK-001", true],
    ],
  );
  const mutated = analyze(
    {
      ...files,
      "legacy/shared.tsx":
        files["legacy/shared.tsx"] + "\nextensions.push('ts');",
    },
    packs,
  );
  assert.deepEqual(
    mutated.findings.filter((x) => !x.advisory),
    [],
  );
  assert.ok(
    mutated.unknown.some((x) => x.consumer === "" && x.pack === "nextjs"),
  );
});

test("a nested module-format manifest keeps routes in the application", () => {
  const report = analyze(
    {
      ...baseline,
      "app/items/package.json": '{"type":"module"}',
      "app/items/page.tsx": conflict["app/page.tsx"],
      "app/items/route.ts": conflict["app/route.ts"],
    },
    packs,
  );
  assert.deepEqual(
    report.findings.map((x) => [x.consumer, x.rule]),
    [["", "NEXT-APP-001"]],
  );
});

test("a README-only app directory selects the root in live and staged views", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "assist-consumer-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  function put(file, content) {
    const target = path.join(root, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
  }
  const git = (...args) =>
    execFileSync("git", ["-c", "core.hooksPath=/dev/null", ...args], {
      cwd: root,
    });
  for (const [file, bytes] of Object.entries(baseline)) put(file, bytes);
  for (const [file, bytes] of Object.entries(conflict))
    put("src/" + file, bytes);
  const assertConflict = (files) =>
    assert.deepEqual(
      analyze(files, packs).findings.map((x) => x.rule),
      ["NEXT-APP-001"],
    );
  const assertRootSelected = (files) => {
    assert.equal(files["app/"], "");
    assert.equal(files["app/README.md"], undefined);
    const report = analyze(files, packs);
    assert.deepEqual(report.findings, []);
    assert.ok(!report.map.some((x) => x.kind === "entry"));
  };
  assertConflict(snapshot(root));
  put("app/README.md", "Outside source input");
  assertRootSelected(snapshot(root));
  git("init", "-q");
  git("add", ".");
  assertRootSelected(snapshot(root));
  assertRootSelected(staged(root, true));
  fs.rmSync(path.join(root, "app"), { recursive: true });
  assertConflict(snapshot(root));
  assertRootSelected(staged(root, true));

  put("app/page.tsx/README.md", "Inside a directory named like a route");
  put("app/route.ts", conflict["app/route.ts"]);
  assert.deepEqual(analyze(snapshot(root), packs).findings, []);
});
