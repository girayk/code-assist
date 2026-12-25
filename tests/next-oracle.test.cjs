const assert = require("node:assert/strict");
const { test } = require("node:test");
const { analyze, compare } = require("../.build/engine");
const { loadPacks } = require("../.build/pack");
const pack = loadPacks("packs").find((pack) => pack.name === "nextjs");
const manifest = {
  "package.json": JSON.stringify({ dependencies: { next: pack.version } }),
  "package-lock.json": JSON.stringify({
    packages: { "node_modules/next": { version: pack.version } },
  }),
};

test("plans group checks for literal dotted URLs", () => {
  const rule = "NEXT-GROUP-001";
  const first = "app/(shop)/guide.html/page.js";
  const page = "export default function Page(){return <main>Guide</main>}";
  for (const [second, expected] of [
    ["app/(marketing)/guide.html/page.js", ["violation"]],
    ["app/(marketing)/guide.pdf/page.js", ["pass", "pass"]],
    ["app/(marketing)/[guide].html/page.js", ["pass"]],
    ["app/(marketing)/(.)guide.html/page.js", ["pass"]],
    ["app/@modal/guide.html/page.js", ["pass"]],
  ]) {
    const report = analyze({ ...manifest, [first]: page, [second]: page }, [
      pack,
    ]);
    const coverage = report.coverage.find((entry) => entry.rule === rule);
    assert.equal(coverage.planned, expected.length, second);
    assert.equal(coverage.count, expected.length, second);
    assert.deepEqual(
      report.evaluations
        .filter((evaluation) => evaluation.rule === rule)
        .map((evaluation) => evaluation.outcome),
      expected,
      second,
    );
    assert.equal(
      report.findings.filter((finding) => finding.rule === rule).length,
      expected.includes("violation") ? 1 : 0,
      second,
    );
  }
});

const configReport = (code, extra = {}) =>
  analyze({ ...manifest, "next.config.js": code, ...extra }, [pack]);
for (const [id, field, good, bad] of [
  [
    "NEXT-CONFIG-001",
    "pageExtensions",
    ["['js']", "['view.js','ts']"],
    ["[]", "'js'", "[42]", "['js',null]"],
  ],
  ["NEXT-CONFIG-002", "distDir", ["'.next'", "'out'"], ["'  '", "false"]],
  [
    "NEXT-CONFIG-003",
    "basePath",
    ["''", "'/docs'"],
    ["'/'", "'/docs/'", "'docs'", "true"],
  ],
  [
    "NEXT-TARGET-001",
    "target",
    ["'server'", "false", "''"],
    ["'serverless'", "'experimental-serverless-trace'"],
  ],
])
  test(id + " classifies effective settings and preserves uncertainty", () => {
    const state = (source, expected) => {
      const report = configReport(source);
      const rows = report.evaluations.filter((x) => x.rule === id);
      assert.deepEqual(
        rows.map((x) => x.outcome),
        [expected],
        source,
      );
      assert.deepEqual(
        report.findings.map((x) => x.rule),
        expected === "violation" ? [id] : [],
        source,
      );
      return report;
    };
    const config = (value) => "module.exports={" + field + ":" + value + "}";
    for (const value of good) state(config(value), "pass");
    for (const value of bad) state(config(value), "violation");
    for (const value of ["undefined", "null"])
      state(config(value), "inapplicable");
    state("module.exports={}", "inapplicable");
    state(config("runtime()"), "unknown");
    state(
      "module.exports={" + field + ":" + bad[0] + ",...runtime()}",
      "unknown",
    );
    const valid = state(
      config(bad[0]) + ";module.exports." + field + "=" + good[0],
      "pass",
    );
    const invalid = state(
      config(good[0]) + ";module.exports." + field + "=" + bad[0],
      "violation",
    );
    const diff = compare(valid, invalid);
    assert.deepEqual(
      [...diff.added, ...diff.advisory].map((x) => x.rule),
      [id],
    );
  });

test("a configuration in a constant is read behind module.exports", () => {
  const state = (body) =>
    configReport(body)
      .evaluations.filter((x) => x.rule === "NEXT-CONFIG-003")
      .map((x) => x.outcome);
  const config = "const config = { basePath: 'bad' };\n";
  assert.deepEqual(state(config + "module.exports = config;"), ["violation"]);
  assert.deepEqual(state(config + "module.exports = { ...config };"), [
    "violation",
  ]);
  for (const body of [
    "change(config);\nmodule.exports = config;",
    "module.exports = config;\nmodule.exports.basePath = runtime();",
    "const module = {};\nmodule.exports = config;",
  ])
    assert.notDeepEqual(state(config + body), ["violation"], body);
});

test("dynamic extensions and separate invalid settings keep independent outcomes", () => {
  const result = configReport(
    "module.exports={pageExtensions:['js',extension()],basePath:'hidden-value'}",
  );
  assert.deepEqual(
    result.findings.map((x) => x.rule),
    ["NEXT-CONFIG-003"],
  );
  assert.ok(!JSON.stringify(result.findings).includes("hidden-value"));
  assert.equal(
    result.evaluations.find((x) => x.rule === "NEXT-CONFIG-001").outcome,
    "unknown",
  );
  assert.equal(
    result.scans.find((x) => x.domain === "ownership discovery").complete,
    false,
  );
});

test("unsupported config files cannot prove settings or ownership", () => {
  const pair = { "app/page.jsx": "", "app/route.js": "" };
  const unsupported = analyze(
    {
      ...manifest,
      ...pair,
      "next.config.cjs": "module.exports={basePath:'bad'}",
    },
    [pack],
  );
  assert.deepEqual(unsupported.findings, []);
  assert.ok(
    unsupported.unknown.some(
      (x) => x.reason === "Unsupported configuration filename",
    ),
  );
  assert.deepEqual(
    configReport("module.exports={pageExtensions:null}", pair).findings.map(
      (f) => f.rule,
    ),
    ["NEXT-APP-001"],
  );
});

test("leading dots in static page names do not bypass group discovery", () => {
  const page = "export default function Page(){return null}";
  const first = "app/(one)/.well-known/info/page.js";
  const second = "app/(two)/.well-known/info/page.js";
  for (const [other, count, conflicts] of [
    [second, 1, 1],
    [second.replace("info", "other"), 2, 0],
    [second.replace("info", "[slug]"), 1, 0],
  ]) {
    const report = analyze({ ...manifest, [first]: page, [other]: page }, [
      pack,
    ]);
    const row = report.coverage.find((item) => item.rule === "NEXT-GROUP-001");
    assert.equal(row.planned, count, other);
    assert.equal(row.count, count, other);
    assert.equal(
      report.findings.filter((x) => x.rule === row.rule).length,
      conflicts,
    );
  }
  const opaque = configReport("module.exports = runtime()", {
    [first]: page,
    [second]: page,
  });
  assert.ok(opaque.unknown.length);
  assert.deepEqual(
    opaque.findings.map((x) => [x.rule, x.advisory]),
    [["NEXT-GROUP-001", true]],
  );
});

test("only covered configuration branches can block a new edit", () => {
  for (const [field, rule, wrongType, rejected, good] of [
    ["pageExtensions", "NEXT-CONFIG-001", "'js'", "[]", "['js']"],
    ["distDir", "NEXT-CONFIG-002", "false", "'  '", "'out'"],
  ]) {
    const read = (value) =>
      configReport("module.exports={" + field + ":" + value + "}");
    const valid = read(good),
      advice = read(wrongType),
      violation = read(rejected);
    assert.deepEqual(compare(valid, advice).added, []);
    assert.deepEqual(
      compare(valid, advice).advisory.map((f) => f.rule),
      [rule],
    );
    assert.deepEqual(
      compare(advice, violation).added.map((f) => f.rule),
      [rule],
    );
    assert.deepEqual(compare(violation, advice).added, []);
    assert.deepEqual(
      compare(violation, advice).advisory.map((f) => f.rule),
      [rule],
    );
  }
});

test("an unresolved layout does not erase direct setting evidence", () => {
  const before = configReport(
    "module.exports={pageExtensions:runtime(),distDir:'out'}",
  );
  const after = configReport("module.exports={pageExtensions:[],distDir:''}");
  const change = compare(before, after);
  assert.deepEqual(
    change.added.map((x) => x.rule),
    ["NEXT-CONFIG-002"],
  );
  assert.deepEqual(
    change.uncertain.map((x) => x.rule),
    ["NEXT-CONFIG-001"],
  );
  const recovered = configReport("module.exports={pageExtensions:['js']}", {
    "app/page.js": "",
    "app/route.js": "",
  });
  assert.ok(
    compare(before, recovered).uncertain.some((f) => f.rule === "NEXT-APP-001"),
  );
});

test("CommonJS export order selects one active application root per workspace", () => {
  const js = "exports.pageExtensions=['js']";
  const both = "exports['pageExtensions']=['js','jsx']";
  for (const root of ["app", "src/app"]) {
    for (const [source, expected] of [
      [js, "pass"],
      [both, "violation"],
      [both + ";" + js, "pass"],
      [js + ";module.exports.pageExtensions=['js','jsx']", "violation"],
      [both + ";module.exports={pageExtensions:['js']};" + both, "pass"],
      [js + ";if(flag)" + both, "unknown"],
      [js + ";exports=other", "unknown"],
      ["const exports={};" + both, "unknown"],
      [both + ";configure(exports)", "unknown"],
    ]) {
      const files = {
        "package.json": "{}",
        "package-lock.json": JSON.stringify({
          packages: {
            "node_modules/next": { version: pack.version },
            "apps/a": { dependencies: { next: pack.version } },
            "apps/b": { dependencies: { next: pack.version } },
          },
        }),
      };
      for (const app of ["apps/a/", "apps/b/"]) {
        files[app + "package.json"] = manifest["package.json"];
        files[app + "next.config.js"] = app === "apps/a/" ? source : js;
        files[app + root + "/items/page.jsx"] = "";
        files[app + root + "/items/route.js"] = "";
        if (root === "app") {
          files[app + "src/app/ignored/page.js"] = "";
          files[app + "src/app/ignored/route.js"] = "";
        }
      }
      const report = analyze(files, [pack]);
      const scope = (name) => name + "#nextjs";
      for (const [name, result] of [
        ["apps/a", expected],
        ["apps/b", "pass"],
      ]) {
        const row = report.coverage.find(
          (x) => x.rule === "NEXT-APP-001" && x.scope === scope(name),
        );
        const count = result === "unknown" ? 0 : 1;
        assert.deepEqual([row.planned, row.count], [count, count], source);
        assert.equal(
          report.scans.find(
            (x) =>
              x.scope === scope(name) && x.domain === "ownership discovery",
          ).complete,
          result !== "unknown",
          source,
        );
      }
      assert.deepEqual(
        report.findings.map((x) => [x.consumer, x.rule]),
        expected === "violation" ? [["apps/a", "NEXT-APP-001"]] : [],
        source,
      );
    }
  }
});
test("exports cannot prove a CommonJS configuration in an ES module", () => {
  for (const name of ["next.config.mjs", "next.config.js"]) {
    const report = analyze(
      {
        ...manifest,
        "package.json": JSON.stringify({
          ...JSON.parse(manifest["package.json"]),
          type: "module",
        }),
        [name]: "exports.pageExtensions=[]",
      },
      [pack],
    );
    assert.deepEqual(report.findings, []);
    assert.ok(report.unknown.length);
  }
});

test("configuration factories with unused inputs resolve within each workspace", () => {
  const source = 'import { settings, extensions } from "./settings.mjs"; ';
  const factory = "export default (phase, context) => settings()";
  const rule = "NEXT-APP-001";
  for (const [config, helper, expected] of [
    [factory, "return {pageExtensions:['js','jsx']}", "violation"],
    [
      "export default (phase) => settings(extensions)",
      "return {pageExtensions:value}",
      "violation",
    ],
    [
      "export default async (phase) => settings()",
      "return {pageExtensions:['js']}",
      "pass",
    ],
    [
      "export default (phase) => settings({phase})",
      "return {pageExtensions:['js','jsx']}",
      "unknown",
    ],
    [
      "export default (phase = runtime()) => settings()",
      "return {pageExtensions:['js','jsx']}",
      "unknown",
    ],
    [
      "export default (...input) => settings()",
      "return {pageExtensions:['js','jsx']}",
      "unknown",
    ],
    [
      "export default (phase, {defaultConfig}) => settings()",
      "return {pageExtensions:['js','jsx']}",
      "unknown",
    ],
    [
      "export default function(phase) { return settings(arguments[0]) }",
      "return {pageExtensions:['js','jsx']}",
      "unknown",
    ],
    [
      factory,
      "const config={pageExtensions:['js','jsx']}; configure(config); return config",
      "unknown",
    ],
  ]) {
    const files = {
      "package.json": "{}",
      "package-lock.json": JSON.stringify({
        packages: {
          "node_modules/next": { version: pack.version },
          "apps/a": { dependencies: { next: pack.version } },
          "apps/b": { dependencies: { next: pack.version } },
        },
      }),
    };
    for (const app of ["a", "b"]) {
      const dir = "apps/" + app + "/";
      files[dir + "package.json"] = manifest["package.json"];
      files[dir + "next.config.mjs"] =
        source + (app === "a" ? config : factory);
      files[dir + "settings.mjs"] =
        "export const extensions=['js','jsx']; export function settings(value){" +
        (app === "a" ? helper : "return {pageExtensions:['js']}") +
        "}";
      files[dir + "app/items/page.jsx"] = "";
      files[dir + "app/items/route.js"] = "";
    }
    const report = analyze(files, [pack]);
    for (const [app, outcome] of [
      ["a", expected],
      ["b", "pass"],
    ]) {
      const scope = "apps/" + app + "#nextjs";
      const row = report.coverage.find(
        (x) => x.scope === scope && x.rule === rule,
      );
      assert.deepEqual([row.planned, row.count], [1, 1], config);
      assert.equal(
        report.scans.find(
          (x) => x.scope === scope && x.domain === "ownership discovery",
        ).complete,
        outcome !== "unknown",
        config,
      );
    }
    assert.deepEqual(
      report.findings.map((x) => [x.consumer, x.rule, !!x.advisory]),
      // Default file names are assumed when the settings cannot be read.
      expected === "pass" ? [] : [["apps/a", rule, expected === "unknown"]],
      config,
    );
  }
});

// Every row is the result of a real `next build`, see
// docs/research/next-release-review.md.
const every = ["15.5.26", "15.5.26 --turbopack", "16.3.5", "16.3.5 --webpack"];
every.push("16.5.2", "16.5.2 --webpack");
const on16 = every.filter((x) => x.startsWith("16"));
const webpack = ["15.5.26", "16.3.5 --webpack", "16.5.2 --webpack"];
for (const [name, paths, failing] of [
  ["group below the page", ["", "(g)/"], ["15.5.26", "16.3.5 --webpack"]],
  ["group below a folder", ["x/", "x/(g)/"], ["15.5.26", "16.3.5 --webpack"]],
  ["group in a group", ["(a)/", "(a)/(b)/"], ["15.5.26", "16.3.5 --webpack"]],
  ["group below a parameter", ["[id]/", "[id]/(g)/"], []],
  ["two groups", ["(a)/x/", "(b)/x/"], every],
  ["parameter beside a group", ["[id]/", "(g)/[id]/"], every],
  ["parameter in two groups", ["(a)/[id]/", "(b)/[id]/"], every],
  ["path below a parameter", ["(a)/b/[id]/e/", "(b)/b/[id]/e/"], every],
  ["rest parameter", ["(a)/[...s]/", "(b)/[...s]/"], webpack],
  ["optional rest parameter", ["(a)/[[...s]]/", "(b)/[[...s]]/"], webpack],
  [
    "different parameter names",
    ["(a)/[id]/", "(b)/[slug]/"],
    on16,
  ],
  ["different paths", ["(a)/[id]/a/", "(b)/[slug]/b/"], []],
  ["different rest names", ["(a)/[...r]/", "(b)/[...q]/"], on16],
  ["different optional rest names", ["(a)/[[...r]]/", "(b)/[[...q]]/"], on16],
  ["different rest names in one folder", ["[...r]/", "[...q]/"], on16],
  ["different rest names below a folder", ["[...r]/", "(b)/[...q]/"], on16],
  ["rest names below a parameter", ["(a)/[i]/[...r]/", "(b)/[i]/[...q]/"], on16],
  ["parameter and rest names", ["(a)/[i]/[...r]/", "(b)/[j]/[...q]/"], on16],
  ["parameter names above one rest", ["(a)/[i]/[...r]/", "(b)/[j]/[...r]/"], on16],
  ["rest and optional rest", ["(a)/[...r]/", "(b)/[[...q]]/"], []],
  ["optional rest below the path", ["(a)/z/", "(b)/z/[[...q]]/"], on16],
  ["optional rest in the folder", ["z/", "z/[[...q]]/"], on16],
  ["optional rest below a group", ["z/", "(b)/z/[[...q]]/"], on16],
  ["optional rest beside a group", ["(a)/z/", "z/[[...q]]/"], on16],
  ["optional rest below a parameter", ["(a)/[i]/", "(b)/[i]/[[...q]]/"], on16],
  ["optional rest and another name", ["(a)/[i]/", "(b)/[j]/[[...q]]/"], on16],
  ["rest below the path", ["(a)/z/", "(b)/z/[...q]/"], []],
  ["rest beside a parameter", ["(a)/[i]/", "(b)/[...q]/"], []],
  ["optional rest beside a parameter", ["(a)/[i]/", "(b)/[[...q]]/"], []],
  ["optional rest beside a path", ["(a)/z/", "(b)/[[...q]]/"], []],
])
  test("group conflicts follow the release and the bundler: " + name, () => {
    const page = "export default function Page(){return null}";
    const layout =
      "export default function L({children}){return <html><body>{children}</body></html>}";
    const blocked = every.filter((build) => {
      const [version, ...flags] = build.split(" ");
      const report = analyze(
        {
          "package.json": JSON.stringify({
            dependencies: { next: version },
            scripts: { build: ["next build", ...flags].join(" ") },
          }),
          "package-lock.json": JSON.stringify({
            packages: { "node_modules/next": { version } },
          }),
          "app/layout.js": layout,
          ...Object.fromEntries(paths.map((x) => ["app/" + x + "page.js", page])),
        },
        [pack],
      );
      assert.ok(report.findings.every((f) => !f.advisory), build);
      return report.findings.some((f) => f.rule === "NEXT-GROUP-001");
    });
    assert.deepEqual(blocked, failing);
  });

// Real builds, see docs/research/next-release-review.md. A layout, loading or
// error file without a page at or below its folder is not part of a route.
for (const [name, paths, blocks] of [
  ["no page", ["z/page.js"], false],
  ["a route handler only", ["z/page.js", "x/route.js"], false],
  ["a default file only", ["z/page.js", "x/default.js"], false],
  ["an image file only", ["z/page.js", "x/opengraph-image.js"], false],
  ["a page in the folder", ["x/page.js"], true],
  ["a page below", ["x/y/page.js"], true],
  ["a page in a slot", ["z/page.js", "x/@s/page.js"], true],
])
  test("segment files count only above a page: " + name, () => {
    const page = "export default function P(){return null}";
    const hook = "import {useState} from 'react';console.log(typeof useState);" + page;
    const meta = "'use client';export const metadata={title:'x'};" + page;
    for (const [file, text, rule] of [
      ["layout", hook, "NEXT-RSC-001"],
      ["template", hook, "NEXT-RSC-001"],
      ["loading", hook, "NEXT-RSC-001"],
      ["not-found", hook, "NEXT-RSC-001"],
      ["layout", meta, "NEXT-CLIENT-001"],
      ["error", page, "NEXT-FILE-001"],
    ]) {
      const rows = (dir, others) =>
        analyze(
          {
            ...manifest,
            ...Object.fromEntries(
              others.map((x) => [
                "app/" + x,
                x.endsWith("route.js")
                  ? "export function GET(){return new Response('')}"
                  : page,
              ]),
            ),
            ["app/" + dir + file + ".js"]: text,
          },
          [pack],
        ).findings.filter((f) => !f.advisory).map((f) => f.rule);
      assert.deepEqual(rows("x/", paths), blocks ? [rule] : [], file);
      // The root also serves the pages that the framework adds.
      assert.deepEqual(rows("", ["x/route.js"]), [rule], file);
    }
  });

test("without any page, the root files follow the release", () => {
  const files = (version) => ({
    "package.json": JSON.stringify({ dependencies: { next: version } }),
    "package-lock.json": JSON.stringify({
      packages: { "node_modules/next": { version } },
    }),
    "app/x/route.js": "export function GET(){return new Response('')}",
    "app/error.js": "export default function E(){return null}",
  });
  for (const [version, blocks] of [["15.5.26", 0], ["16.3.5", 1], ["16.5.2", 1]])
    assert.equal(analyze(files(version), [pack]).findings.length, blocks, version);
});

test("a global error file counts only in the root", () => {
  const page = "export default function P(){return null}";
  const rows = (file) =>
    analyze({ ...manifest, "app/x/page.js": page, [file]: page }, [pack])
      .findings.map((f) => f.rule);
  assert.deepEqual(rows("app/global-error.js"), ["NEXT-FILE-001"]);
  assert.deepEqual(rows("app/x/global-error.js"), []);
});

test("the bundler of a build comes from every script that runs it", () => {
  const page = "export default function Page(){return null}";
  const found = (scripts) =>
    analyze(
      {
        "package.json": JSON.stringify({ dependencies: { next: "16.3.5" }, scripts }),
        "package-lock.json": JSON.stringify({
          packages: { "node_modules/next": { version: "16.3.5" } },
        }),
        "app/x/page.js": page,
        "app/x/(g)/page.js": page,
      },
      [pack],
    ).findings.some((f) => f.rule === "NEXT-GROUP-001");
  assert.equal(found(undefined), false);
  assert.equal(found({ build: "next build" }), false);
  assert.equal(found({ build: "next build $FLAGS" }), false);
  assert.equal(found({ dev: "next dev --webpack" }), false);
  assert.equal(found({ build: "next build --webpack" }), true);
  assert.equal(
    found({ build: "npm run gen && A=1 next build --debug --webpack" }),
    true,
  );
  assert.equal(found({ build: "next build", old: "next build --webpack" }), true);
});
