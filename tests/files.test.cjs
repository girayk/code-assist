const { test } = require("node:test");
const assert = require("node:assert/strict");
const { loadPacks } = require("../.build/pack");
const { analyze, compare } = require("../.build/engine");
const packs = loadPacks("packs");
const run = (files) =>
  analyze(
    {
      "package.json":
        '{"dependencies":{"@nestjs/core":"12.7.2","next":"16.5.2","@sveltejs/kit":"3.5.3"}}',
      "package-lock.json":
        '{"packages":{"node_modules/@nestjs/core":{"version":"12.7.2"},"node_modules/@nestjs/common":{"version":"12.7.2"},"node_modules/next":{"version":"16.5.2"},"node_modules/@sveltejs/kit":{"version":"3.5.3"}}}',
      ...files,
    },
    packs,
  );
const entries = (r) => r.map.filter((x) => x.kind === "entry");
test("three framework packs can coexist with independent route policies", () => {
  const x = run({
    "controller.ts":
      "import {Controller, Get} from '@nestjs/common';@Controller('items') class C{@Get() list(){}}",
    "src/routes/items/+page.svelte": "opaque",
    "src/routes/items/+server.js": "export function GET(){}",
    "app/items/page.tsx": "",
    "app/items/route.ts": "export function GET(){return new Response(null)}",
  });
  assert.ok(x.map.some((m) => m.kind === "route" && m.pack === "nestjs"));
  assert.deepEqual(
    entries(x)
      .filter((e) => e.pack === "sveltekit")
      .map((e) => e.key)
      .sort(),
    ["endpoint", "page"],
  );
  assert.deepEqual(
    x.findings.map((f) => f.rule),
    ["NEXT-APP-001"],
  );
  assert.equal(x.unknown.length, 0);
  const config = run({
    "svelte.config.js": "export default config()",
    "src/routes/items/+page.svelte": "",
  });
  assert.ok(config.unknown.length);
  assert.equal(entries(config).length, 0);
});
test("physical segments preserve groups, private paths, slots, parameters and interception", () => {
  const report = run({
    "src/app/(store)/@cart/[[...items]]/page.tsx":
      "export default function Page(){}",
    "src/app/(store)/@cart/(.)[id]/layout.tsx": "",
    "src/app/(store)/@cart/(.)[id]/view/page.tsx": "",
    "src/app/_internal/page.tsx": "",
    "src/app/shop/default.tsx": "",
    "src/app/shop/error.tsx": "'use client';export default function Error(){}",
    "src/app/shop/loading.tsx": "",
    "src/app/shop/not-found.tsx": "",
    "src/app/shop/item/page.tsx": "",
  });
  const list = entries(report);
  assert.equal(list.length, 8);
  const x = list.find((x) => x.file.includes("[[...items]]"));
  assert.deepEqual(x.facts.params, ["2:items:optional:rest"]);
  assert.deepEqual(x.facts.groups, ["(store)"]);
  assert.deepEqual(x.facts.slots, ["@cart"]);
  assert.equal(x.facts.pattern, "/[[...items]]");
  assert.deepEqual(x.facts.exports, ["default"]);
  assert.deepEqual(list.find((x) => x.key === "layout").facts.markers, ["(.)"]);
  assert.deepEqual(
    list.find((x) => x.key === "errorBoundary").facts.directives,
    ["use client"],
  );
});
test("export obligations exclude type-only exports, API routes and ambiguous barrels", () => {
  const file = "pages/[slug].tsx";
  const paths = "export function getStaticPaths(){}";
  const ok = paths + ";export const getStaticProps=async()=>({props:{}})";
  for (const src of [
    paths,
    ok + ";export function getServerSideProps(){}",
    paths + ";export type getStaticProps=string",
  ]) {
    const result = compare(run({ [file]: ok }), run({ [file]: src }));
    assert.deepEqual(
      result.added.map((x) => x.rule),
      ["NEXT-PAGES-001"],
    );
  }
  const b = run({ [file]: paths + ";export * from './missing'" });
  assert.equal(b.findings.length, 0);
  assert.ok(b.unknown.length);
  assert.equal(
    run({ "pages/api/list.ts": paths, "app/examples/page.ts": paths }).findings
      .length,
    0,
  );
  assert.equal(run({ [file]: ok }).findings.length, 0);
});
test("metadata conflicts are scoped to the same reachable file and follow named re-exports", () => {
  const files = {
    "app/page.tsx":
      "export {m as metadata} from '../data';\nexport function generateMetadata(){}",
    "data.ts": "export const m={}",
  };
  const result = run(files);
  assert.deepEqual(
    result.findings.map((x) => x.rule),
    ["NEXT-META-001"],
  );
  assert.equal(result.findings[0].related[0].line, 2);
  assert.equal(
    run({
      "app/layout.tsx": "export const metadata={}",
      "app/page.tsx": "export function generateMetadata(){}",
    }).findings.length,
    0,
  );
  assert.equal(
    run({
      "app/layout.tsx":
        "export type metadata=string; export function generateMetadata(){}",
    }).findings.length,
    0,
  );
});
test("configuration controls extensions and independent directory precedence", () => {
  const r = run({
    "next.config.ts":
      "export default {pageExtensions:['view.ts'],output:'export',headers:async()=>[],redirects:async()=>[],rewrites:async()=>[]}",
    "pages/about.view.ts": "",
    "src/pages/skip.view.ts": "",
    "pages/api/list.view.ts": "",
    "app/route.ts": "",
    "app/route.view.ts":
      "export const runtime='edge';export function POST(){return new Response(null)}",
    "src/proxy.view.ts": "",
    "instrumentation.view.ts": "",
  });
  const byRole = entries(r)
    .map((x) => x.key)
    .sort();
  assert.deepEqual(byRole, [
    "apiRoute",
    "instrumentation",
    "pagesPage",
    "proxy",
    "routeHandler",
  ]);
  assert.deepEqual(
    entries(r).find((x) => x.key === "routeHandler").facts.exports,
    ["POST", "runtime"],
  );
  assert.deepEqual(
    r.map
      .filter((x) => x.kind === "setting")
      .map((x) => x.key)
      .sort(),
    ["headers", "output", "pageExtensions", "redirects", "rewrites"],
  );
});
test("Pages route sorting tracks the last file stem, catch-all position and repeated parameters", () => {
  const r = run({
    "pages/a/[...all]/after.ts": "",
    "pages/b/[id]/[...id].tsx": "",
    "pages/c/[[...rest]]/index.ts": "",
  });
  assert.deepEqual(r.findings.map((f) => f.rule).sort(), [
    "NEXT-DYN-001",
    "NEXT-DYN-002",
  ]);
  assert.equal(
    entries(r).find((x) => x.file.includes("/c/")).facts.pattern,
    "/c/[[...rest]]",
  );
  assert.ok(
    entries(r)
      .find((x) => x.file.includes("/b/"))
      .facts.params.includes("2:id:required:rest"),
  );
});
test("compare each dynamic sibling name pair once and never cross router roots", () => {
  const base = {
    "pages/news/[id]/index.tsx": "",
    "pages/news/[id]/about.ts": "",
    "app/news/[slug]/page.tsx": "",
    "pages/api/news/[slug].ts": "",
  };
  const result = run(base);
  assert.equal(result.findings.length, 0);
  const added = compare(
    result,
    run({
      ...base,
      "pages/news/[slug].ts": "",
      "pages/news/[slug]/more.ts": "",
    }),
  ).added;
  assert.equal(added.length, 1);
  assert.equal(added[0].rule, "NEXT-DYN-003");
  assert.equal(added[0].related.length, 1);
});
test("static output labels are evidence only and use the last configuration write", () => {
  const r = run({
    "next.config.js": "module.exports={...options, output:'export'}",
  });
  assert.ok(r.map.some((x) => x.key === "staticExport"));
  assert.equal(r.findings.length, 0);
  assert.ok(
    !run({
      "next.config.js": "module.exports={output:'export',...dynamic}",
    }).map.some((x) => x.key === "staticExport"),
  );
});
const config = (body) =>
  run({ "next.config.ts": "export default {" + body + "}" });
test("callback projections validate typed redirect status and fallback booleans without executing code", () => {
  const routes = (fields) =>
    config(
      'async redirects(){return [{source:"/x",destination:"/y",' +
        fields +
        "}]}",
    );
  for (const input of [
    "permanent:false",
    "statusCode:301",
    "statusCode:308",
    "statusCode:0,permanent:true",
  ])
    assert.deepEqual(routes(input).findings, []);
  for (const input of [
    'permanent:"yes"',
    "statusCode:404",
    'statusCode:"301",permanent:false',
    "",
  ]) {
    const r = routes(input);
    assert.deepEqual(
      r.findings.map((x) => x.rule),
      ["NEXT-REDIRECT-001"],
    );
  }
  assert.equal(routes("...options").findings.length, 0);
  assert.ok(routes("...options").unknown.length);
  const x = config('async redirects(){throw new Error("never");return [{}]}');
  assert.ok(x.unknown.length);
  assert.equal(x.findings.length, 0);
});
test("header items require pairs, preserve outer empty lists and never emit actual values", () => {
  const hdr = (s) => config("headers:async()=>" + s);
  assert.equal(hdr("[]").findings.length, 0);
  for (const bad of ["[]", '[{key:"x",value:1}]', '[{value:"x"}]']) {
    assert.deepEqual(
      hdr('[{source:"/",headers:' + bad + "}]").findings.map((x) => x.rule),
      ["NEXT-HEADER-001"],
    );
  }
  const ok = hdr('[{source:"/",headers:[{key:"X",value:"NEVER_PERSIST"}]}]');
  assert.equal(ok.findings.length, 0);
  assert.doesNotMatch(JSON.stringify(ok), /NEVER_PERSIST/);
});
test("phased rewrites stay separate and preserve independent evidence despite other unresolved phases", () => {
  const r = config(
    `rewrites:async()=>({beforeFiles:[{source:'/x',destination:'https://site/'}],afterFiles:[{source:'x',destination:'/a'},{source:'/b'}],fallback:external})`,
  );
  assert.equal(r.findings.length, 2);
  assert.ok(
    r.findings.every(
      (x) => x.rule === "NEXT-REWRITE-001" && x.message.includes("afterFiles"),
    ),
  );
  assert.deepEqual(r.unknown[0].rules, ["NEXT-REWRITE-001"]);
  assert.equal(r.map.filter((x) => x.key === "rewrite").length, 3);
  assert.equal(
    config("rewrites:()=>[{source:'/hello',destination:'/another'}]").findings
      .length,
    0,
  );
});
test("default entry evidence requires a local function and locale settings require explicit configuration", () => {
  const files = {
    "app/[lang]/page.tsx": "export default function Page(){}",
    "app/layout.tsx": "'use client';export default function Layout(){}",
    "app/team/page.tsx": "export {default} from './widget'",
    "app/team/widget.tsx": "export default function Widget(){}",
    "pages/other.tsx": "export default function Other(){}",
  };
  const r = run(files);
  assert.deepEqual(
    r.map.filter((x) => x.key === "serverComponent").map((x) => x.file),
    ["app/[lang]/page.tsx"],
  );
  assert.equal(
    r.map.some((x) => x.key === "locale"),
    false,
  );
  const locale = run({
    ...files,
    "next.config.ts":
      "export default {i18n:{locales:['en'],defaultLocale:'en'}}",
  }).map.find((x) => x.key === "locale");
  assert.deepEqual(locale.facts.fields, ["defaultLocale", "locales"]);
});
test("plugin layouts use the exported plugin, relative roots and independent extension lists", () => {
  const runWith = (options, more = "") =>
    run({
      "vite.config.ts": `import {defineConfig} from 'vite'
 import {sveltekit as kit} from '@sveltejs/kit/vite'
 const config=defineConfig({plugins:[kit(${options})${more}]});export default config`,
      "src/routes/+page.svelte": "",
      "views/(team)/[id=digits]/+page.svelte": "",
      "views/(team)/[id=digits]/+server.ts": "",
      "views/(team)/[id=digits]/+server.js": "",
      "views/+layout.server.js": "",
    });
  const result = runWith("{files:{routes:'./views'},moduleExtensions:['.js']}");
  assert.deepEqual(
    entries(result)
      .map((e) => e.key)
      .sort(),
    ["endpoint", "layoutServerLoad", "page"],
  );
  const { facts } = entries(result).find((x) => x.key === "page");
  assert.deepEqual(facts.matchers, ["1:id:digits"]);
  assert.equal(facts.pattern, "/[id=digits]");
  for (const r of [
    runWith("{files:{routes:runtime()}}"),
    runWith('{files:{routes:"../views"}}'),
    runWith('{extensions:[".unknown"]}'),
    runWith("{}", ",other()"),
    runWith('{router:{type:"hash"}}'),
  ]) {
    assert.ok(r.unknown.some((g) => g.pack === "sveltekit"));
    assert.equal(entries(r).length, 0);
  }
});
test("zero argument config factories resolve imported options without guessing phases", () => {
  const fixture = (config) =>
    run({
      "next.config.mjs":
        "import {options} from './options';export default " + config,
      "options.js": "export const options={pageExtensions:['view.js']}",
      "app/home/page.view.js": "",
      "app/home/route.view.js": "",
    });
  for (const config of [
    "()=>options",
    "async()=>options",
    "Promise.resolve(options)",
  ]) {
    const r = fixture(config);
    assert.deepEqual(
      r.findings.map((f) => f.rule),
      ["NEXT-APP-001"],
    );
  }
  const phase = fixture("phase=>phase?options:{}");
  assert.ok(phase.unknown.length);
  assert.equal(compare(phase, fixture("()=>options")).uncertain.length, 1);
});
test("command checks read immediate options independently of settled layout settings", () => {
  const fixture = (expr) =>
    run({
      "package.json": JSON.stringify({
        dependencies: { next: "16.5.2" },
        scripts: { build: "next build" },
      }),
      "next.config.mjs": "export default " + expr,
    });
  const sync = fixture("()=>({webpack(c){return c}})");
  assert.deepEqual(
    sync.findings.map((f) => f.rule),
    ["NEXT-BUILD-001"],
  );
  for (const expr of [
    "async()=>({webpack(c){return c}})",
    "()=>Promise.resolve({webpack(c){return c}})",
    "{webpack(c){return c},experimental:{turbo:{rules:true}}}",
  ]) {
    const r = fixture(expr);
    assert.deepEqual(r.findings, []);
    assert.equal(compare(r, sync).uncertain.length, 1);
  }
});
test("runtime hints and guarded hook imports stay observational and redact paths", () => {
  const r = run({
    "instrumentation.ts": `export async function register(){if(process.env.NEXT_RUNTIME==='edge')await import('./private-edge')
 const later=()=>import('./nested')}
 export function onRequestError(process){if(process.env.NEXT_RUNTIME==='nodejs')return 1}`,
    "next.config.mjs":
      "export default async()=>({turbopack:{root:'/private-path'},transpilePackages:['private-package'],output:'standalone'})",
  });
  const get = (key) =>
    r.map.find((m) => m.key === key && m.kind !== "implementation").facts;
  assert.deepEqual(get("register"), { branches: ["edge"], dynamicImports: 1 });
  assert.deepEqual(get("onRequestError").branches, []);
  assert.deepEqual(get("workspace").options, ["root=string"]);
  assert.equal(get("deployment").immediate, false);
  assert.equal(get("transpilePackages").items, 1);
  assert.doesNotMatch(JSON.stringify(r.map), /private-path|private-package/);
});
test("a file with an extension that the compiler does not know is no source file", () => {
  const report = run({
    "src/a.ts": "import { Module } from '@nestjs/common';@Module({}) class A{}",
    "src/banner.mjsx": "export const Banner = () => <b>News</b>;",
    "src/page.ctsx": "export const Page = () => <b>News</b>;",
  });
  const sources = report.scans.filter((s) => s.domain.endsWith(" sources"));
  assert.ok(sources.length);
  for (const s of sources) assert.deepEqual(s.inputs, ["src/a.ts"]);
});
