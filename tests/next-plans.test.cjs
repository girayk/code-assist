const { test } = require("node:test");
const assert = require("node:assert/strict");
const { analyze } = require("../.build/engine");
const { loadPacks } = require("../.build/pack");
const coverage = require("../.build/coverage");
const views = require("../.build/views");
const flows = require("../.build/flows");
const pack = loadPacks("packs").find((p) => p.name === "nextjs");
const dependencies = { [pack.dependency]: pack.version, ...pack.requires };

const run = (files) =>
  analyze(
    {
      "package.json": JSON.stringify({ dependencies }),
      "package-lock.json": JSON.stringify({
        packages: Object.fromEntries(
          Object.entries(dependencies).map(([name, version]) => [
            "node_modules/" + name,
            { version },
          ]),
        ),
      }),
      ...files,
    },
    [pack],
  );
const row = (report, rule) => report.coverage.find((x) => x.rule === rule);
const outcomes = (report, rule) =>
  report.evaluations
    .filter((x) => x.rule === rule)
    .map((x) => x.outcome)
    .sort();

test("declares empty entry families when the layout is absent or unresolved", () => {
  for (const files of [{}, { "next.config.ts": "export default runtime()" }]) {
    const report = run(files);
    for (const rule of [
      "NEXT-GROUP-001",
      "NEXT-PAGES-001",
      "NEXT-LAYOUT-001",
      "NEXT-HANDLER-001",
    ]) {
      assert.equal(row(report, rule).planned, 0, rule);
      assert.equal(row(report, rule).count, 0, rule);
    }
    const layout = report.scans.find((x) => x.domain === "file layout");
    assert.equal(layout.complete, !Object.keys(files).length);
    const config = row(report, "NEXT-EXPORT-001");
    assert.equal(config.planned, Object.keys(files).length);
    assert.deepEqual(
      outcomes(report, "NEXT-EXPORT-001"),
      config.planned ? ["unknown"] : [],
    );
  }
});

test("audits path grouping, each route export, and uncertain or inapplicable view entries", () => {
  const report = run({
    "app/(a)/about/page.tsx": "export default () => <p/>",
    "app/(b)/about/page.tsx": "export default () => <p/>",
    "app/(a)/layout.tsx": "export default () => <html><body/></html>",
    "app/(b)/layout.tsx": "export default () => <Shell/>",
    "app/client/page.tsx": "'use client'; export default () => <p/>",
    "app/download/route.ts": `
      export function GET(){return new Response(null)}
      export function POST(){return {}}
      export function PATCH(){if(flag) return null; return new Response(null)}
      export function DELETE(){throw Error()}
    `,
    "src/app/hidden/page.tsx": "export default () => <p/>",
  });
  assert.deepEqual(outcomes(report, "NEXT-LAYOUT-001"), ["pass", "unknown"]);
  assert.deepEqual(outcomes(report, "NEXT-GROUP-001"), ["pass", "violation"]);
  assert.deepEqual(outcomes(report, "NEXT-HANDLER-001"), [
    "inapplicable",
    "pass",
    "unknown",
    "violation",
  ]);
  assert.ok(
    report.evaluations.some(
      (x) =>
        x.file === "app/client/page.tsx" &&
        x.rule === "NEXT-FETCH-001" &&
        x.outcome === "inapplicable",
    ),
  );
  assert.ok(
    report.scans
      .find((x) => x.domain === "entry paths 1")
      .inputs.includes("src/app/hidden/page.tsx"),
  );
  assert.ok(
    !report.map.some(
      (x) => x.kind === "entry" && x.file === "src/app/hidden/page.tsx",
    ),
  );
  for (const rule of ["NEXT-GROUP-001", "NEXT-HANDLER-001", "NEXT-LAYOUT-001"])
    assert.equal(row(report, rule).planned, outcomes(report, rule).length);
});

test("an opaque export scan cannot certify any possibly hidden handler", () => {
  const report = run({ "app/route.ts": "export * from './external'" });
  const scan = report.scans.find((x) => x.domain === "entry exports 1");
  assert.deepEqual(scan.inputs, ["app/route.ts"]);
  assert.equal(scan.complete, false);
  const rule = "NEXT-HANDLER-001";
  const methods = pack.files.flows.find((flow) => flow.rule.id === rule).names;
  assert.equal(row(report, rule).planned, methods.length);
  assert.deepEqual(
    outcomes(report, rule),
    methods.map(() => "unknown"),
  );
});

test("analyze detects a skipped terminal evaluation for a passing view or handler", (t) => {
  const execute = coverage.evaluateCandidates;
  let skipped = new Set();
  t.mock.method(coverage, "evaluateCandidates", (candidates) =>
    execute(candidates.filter((evaluate) => !skipped.has(evaluate))),
  );
  for (const [module, method, files, rule, shouldDrop] of [
    [
      views,
      "planView",
      {
        "app/layout.tsx": "export default () => <html><body/></html>",
      },
      "NEXT-LAYOUT-001",
      (result) => result,
    ],
    [
      flows,
      "planFlows",
      {
        "app/route.ts": "export function GET(){return new Response(null)}",
      },
      "NEXT-HANDLER-001",
      (result) =>
        result[
          pack.files.flows
            .filter((flow) => flow.roles.includes("routeHandler"))
            .findIndex((flow) => flow.rule.id === "NEXT-HANDLER-001")
        ],
    ],
  ]) {
    const original = module[method];
    assert.deepEqual(outcomes(run(files), rule), ["pass"]);
    const spy = t.mock.method(module, method, (...args) => {
      const result = original(...args);
      skipped = new Set([shouldDrop(result)]);
      return result;
    });
    assert.throws(
      () => run(files),
      new RegExp("Missing check result.*" + rule),
    );
    spy.mock.restore();
  }
});

test("retains each prohibited call witness with one evaluation per entry and rule", () => {
  const report = run({
    "app/page.tsx": `import { useEffect as effect } from 'react';
      export default function Page(){
        effect(()=>{});
        effect(()=>{});
        return null;
      }`,
    "app/route.ts": `import { readFileSync } from 'node:fs';
      export const runtime = 'edge';
      export function GET(){
        readFileSync('one');
        readFileSync('two');
        return new Response(null);
      }`,
  });
  // The route file runs on the server too, so it has its own result.
  for (const [rule, expected] of [
    ["NEXT-RSC-001", ["pass", "violation"]],
    ["NEXT-RUNTIME-001", ["violation"]],
  ]) {
    assert.equal(row(report, rule).count, expected.length);
    assert.equal(row(report, rule).planned, expected.length);
    assert.deepEqual(outcomes(report, rule).sort(), expected);
    const findings = report.findings.filter((x) => x.rule === rule);
    assert.equal(findings.length, 2);
    assert.equal(new Set(findings.map((x) => x.line)).size, 2);
  }
});

test("configuration rows are planned by phase before requirements are checked", (t) => {
  const files = {
    "next.config.js":
      "module.exports={async rewrites(){return {beforeFiles:[{source:'/a',destination:'/b'},dynamic()],afterFiles:[{source:'/c'}]}}}",
  };
  const report = run(files);
  assert.deepEqual(outcomes(report, "NEXT-REWRITE-001"), [
    "pass",
    "unknown",
    "violation",
  ]);
  const execute = coverage.evaluateCandidates;
  t.mock.method(coverage, "evaluateCandidates", (tasks, domain) =>
    execute(domain === "collections" ? tasks.slice(1) : tasks),
  );
  assert.throws(() => run(files), /Missing check result.*NEXT-REWRITE-001/);
});

test("script placement follows the imported JSX binding through aliases and opaque returns", () => {
  const check = (expr) =>
    outcomes(
      run({
        "pages/index.tsx":
          "import Loader from 'next/script';export default function Page(){return " +
          expr +
          "}",
      }),
      "NEXT-SCRIPT-001",
    );
  assert.deepEqual(check("getData()"), ["inapplicable"]);
  assert.deepEqual(check("<Other strategy='beforeInteractive'/>"), [
    "inapplicable",
  ]);
  assert.deepEqual(check("ok && <Loader strategy='beforeInteractive'/>"), [
    "unknown",
  ]);
  assert.deepEqual(
    check("<Loader {...options} strategy='beforeInteractive'/>"),
    ["violation"],
  );
  assert.deepEqual(
    check("<Loader strategy='beforeInteractive' {...options}/>"),
    ["unknown"],
  );
});

test("workspace list conflicts require a shared name in the same resolved config", () => {
  const rule = "NEXT-WORKSPACE-001";
  const inspect = (body) => run({ "next.config.js": "module.exports=" + body });
  for (const [body, outcome] of [
    [
      "{transpilePackages:['private-name'],serverExternalPackages:['private-name']}",
      "violation",
    ],
    [
      "{transpilePackages:['private-name'],serverExternalPackages:['other']}",
      "pass",
    ],
    [
      "{transpilePackages:['private-name'],serverExternalPackages:['private-name'],...runtime}",
      "unknown",
    ],
    [
      "{transpilePackages:['private-name'],serverExternalPackages:[...runtime]}",
      "unknown",
    ],
    [
      "{transpilePackages:['private-name'],serverExternalPackages:['private-name']}; module.exports.serverExternalPackages=[]",
      "pass",
    ],
  ]) {
    const report = inspect(body);
    assert.deepEqual(outcomes(report, rule), [outcome], body);
    assert.doesNotMatch(JSON.stringify(report), /private-name/);
  }
  const files = {};
  for (const [root, key] of [
    ["a", "transpilePackages"],
    ["b", "serverExternalPackages"],
  ]) {
    files[root + "/package.json"] = JSON.stringify({ dependencies });
    files[root + "/package-lock.json"] = JSON.stringify({
      packages: { "node_modules/next": { version: pack.version } },
    });
    files[root + "/next.config.js"] = "module.exports={" + key + ":['shared']}";
  }
  const report = run(files);
  assert.equal(report.findings.length, 0);
  assert.equal(outcomes(report, rule).length, 2);
});

test("instrumentation checks only the selected Node entry and a direct truthy non-function", () => {
  const rule = "NEXT-INSTRUMENT-001";
  const invalid = "export const register='broken'";
  const inspect = (source, extra = {}) =>
    outcomes(
      run({
        "app/page.js": "export default function Page(){}",
        "instrumentation.js": source,
        ...extra,
      }),
      rule,
    );
  assert.deepEqual(inspect(invalid), ["violation"]);
  for (const source of [
    "export const register=0",
    "export const register=false",
    "export function register(){}",
    "export const register=()=>{}",
  ])
    assert.deepEqual(inspect(source), ["pass"], source);
  assert.deepEqual(inspect("export const helper=1"), ["inapplicable"]);
  assert.deepEqual(
    inspect(invalid, { "next.config.js": "module.exports={output:'export'}" }),
    ["inapplicable"],
  );
  assert.deepEqual(
    inspect(invalid, {
      "src/pages/index.js": "export default function Home(){}",
      "src/instrumentation.js": "export function register(){}",
    }),
    ["inapplicable", "pass"],
  );
  assert.deepEqual(inspect(invalid, { "instrumentation.ts": invalid }), [
    "unknown",
    "unknown",
  ]);
  for (const source of [
    "export const register=runtime()",
    "export let register=42",
    "export default {};" + invalid,
    "export * from 'outside'",
  ])
    assert.deepEqual(inspect(source), ["unknown"], source);
});
