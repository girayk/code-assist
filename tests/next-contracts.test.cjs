const { test } = require("node:test");
const assert = require("node:assert/strict");
const { analyze, compare } = require("../.build/engine");
const { loadPacks } = require("../.build/pack");
const pack = loadPacks("packs").find((p) => p.name === "nextjs");
const run = (files, p = pack) =>
  analyze(
    {
      "package.json": '{"dependencies":{"next":"16.5.2"}}',
      "package-lock.json":
        '{"packages":{"node_modules/next":{"version":"16.5.2"}}}',
      ...files,
    },
    [p],
  );
const ids = (r) => r.findings.map((f) => f.rule).sort();
test("ancestor markers count public segments only", () => {
  const check = (path) =>
    run({ ["app/" + path + "/page.tsx"]: "export default function Page(){}" });
  for (const path of [
    "(..)post",
    "(group)/@modal/(..)post",
    "x/@modal/(..)(..)post",
  ])
    assert.deepEqual(ids(check(path)), ["NEXT-INTERCEPT-001"]);
  for (const path of [
    "(.)post",
    "(...)post",
    "x/(..)post",
    "a/(g)/b/(..)(..)post",
  ])
    assert.deepEqual(ids(check(path)), []);
  const p = structuredClone(pack);
  p.files.trees[0].traversal.levels["(..)"] = 0;
  assert.deepEqual(ids(run({ "app/(..)post/page.tsx": "" }, p)), []);
});
test("proxy obligations require the selected root and distinguish erased exports and legacy names", () => {
  const check = (src) => run({ "app/page.tsx": "", "proxy.ts": src });
  assert.deepEqual(ids(check("export const config={}")), ["NEXT-PROXY-001"]);
  assert.deepEqual(
    ids(check("export default function p(){};export const runtime='edge'")),
    ["NEXT-PROXY-002"],
  );
  assert.deepEqual(
    ids(check("export type runtime=string;export function proxy(){}")),
    [],
  );
  const r = check("export * from './unknown'");
  assert.deepEqual(ids(r), []);
  assert.ok(r.unknown.length);
  assert.deepEqual(
    ids(
      run({
        "app/page.tsx": "",
        "src/proxy.ts": "",
        "middleware.ts": "export const runtime='edge'",
      }),
    ),
    [],
  );
});
test("static output contracts follow final config writes and active roles", () => {
  const cfg = (fields, files = {}) =>
    run({ ...files, "next.config.ts": "export default {" + fields + "}" });
  const files = {
    "pages/team.ts": "export function getServerSideProps(){}",
    "pages/api/data.ts": "export default function api(){}",
  };
  const active = cfg("output:'export'", files);
  assert.deepEqual(ids(active), ["NEXT-EXPORT-API", "NEXT-EXPORT-SSR"]);
  assert.ok(
    active.findings.every((f) =>
      f.related.some((x) => x.file === "next.config.ts"),
    ),
  );
  for (const fields of ["output:'standalone'", "output:'export',...dynamic()"])
    assert.deepEqual(ids(cfg(fields, files)), []);
  assert.deepEqual(
    ids(cfg("output:'export',i18n:{locales:['en'],defaultLocale:'en'}")),
    ["NEXT-LOCALE-001"],
  );
  assert.deepEqual(ids(cfg("output:'export',cacheComponents:true")), [
    "NEXT-EXPORT-001",
  ]);
  assert.deepEqual(
    ids(cfg("output:'export',cacheComponents:false,i18n:null")),
    [],
  );
  assert.deepEqual(
    ids(
      cfg("output:'export'", {
        "app/api/route.ts": "export function GET(){return new Response('ok')}",
      }),
    ),
    [],
  );
  const maybe = cfg("output:'export',cacheComponents:dynamic()");
  assert.equal(
    compare(maybe, cfg("output:'export',cacheComponents:true")).uncertain
      .length,
    1,
  );
});
test("required link and font fields respect aliases, spreads and distinct option shapes", () => {
  const check = (props, font) =>
    run({
      "view.tsx": `import Jump from 'next/link';import local from 'next/font/local'; const el=<Jump ${props}/>;const f=local(${font})`,
    });
  assert.deepEqual(ids(check("", "{}")), ["NEXT-FONT-001", "NEXT-LINK-001"]);
  assert.deepEqual(
    ids(check("href={{pathname:'/'}}", "{src:[{path:'f.woff'}]}")),
    [],
  );
  assert.deepEqual(ids(check("{...x} href='/'", "{...dynamic,src:'x'}")), []);
  const unknown = check("{...x}", "dynamic()");
  assert.deepEqual(ids(unknown), []);
  assert.equal(compare(unknown, check("", "{}")).uncertain.length, 2);
});
test("direct method returns distinguish plain values, fallthrough, valid constructors and escapes", () => {
  const check = (body) =>
    run({ "app/books/route.ts": "export async function GET(){" + body + "}" });
  for (const code of [
    "",
    "return",
    "return await Promise.resolve({ok:true})",
    "return 'text'",
    "return null",
  ])
    assert.deepEqual(ids(check(code)), ["NEXT-HANDLER-001"], code);
  for (const code of [
    "return new Response('ok')",
    "return Response.json({})",
    "throw Error()",
    "redirect('/')",
    "return runtime()",
  ])
    assert.deepEqual(ids(check(code)), [], code);
  assert.equal(
    compare(check("return runtime()"), check("return {}")).uncertain.length,
    1,
  );
  assert.deepEqual(
    ids(run({ "pages/api/x.ts": "export function POST(){}" })),
    [],
  );
});
test("client exports are refused in every file that the build puts on the server", () => {
  const named =
    "import {useState} from 'react';const later=()=>useState(1);void later;";
  const whole = "import React from 'react';";
  const page = "export default function Page(){return <p/>}";
  const uses = (from) =>
    `import {A} from '${from}';export default function Page(){return <A/>}`;
  const part = "export function A(){return <p/>}";
  const status = (files) => {
    const r = run({ "app/page.tsx": page, ...files });
    const open = r.unknown.some((x) => x.rules?.includes("NEXT-RSC-001"));
    return ids(r).join() || (open ? "unknown" : "pass");
  };
  const bad = "NEXT-RSC-001";
  for (const [files, expected] of [
    ...["loading.tsx", "not-found.tsx", "template.tsx"].flatMap((name) => [
      [{ ["app/" + name]: named + page }, bad],
      [{ ["app/" + name]: "'use client';" + named + page }, "pass"],
    ]),
    [
      {
        "app/api/route.ts":
          named + "export function GET(){return new Response('')}",
      },
      bad,
    ],
    [{ "proxy.ts": named + "export function proxy(){}" }, bad],
    [{ "instrumentation.ts": named + "export function register(){}" }, bad],
    // Files that the server entry imports, directly or not.
    [{ "app/page.tsx": uses("../c"), "c.tsx": named + part }, bad],
    [
      {
        "app/page.tsx": uses("../b"),
        "b.tsx": "export {A} from './c'",
        "c.tsx": named + part,
      },
      bad,
    ],
    [
      {
        "app/page.tsx": uses("../b"),
        "b.tsx": part + ";export * from './c'",
        "c.tsx": named,
      },
      bad,
    ],
    [{ "app/page.tsx": "import '../c';" + page, "c.tsx": named }, bad],
    [
      { "app/page.tsx": uses("../c"), "c.tsx": "'use client';" + named + part },
      "pass",
    ],
    [
      {
        "app/page.tsx": uses("../b"),
        "b.tsx":
          "'use client';import {A as B} from './c';export function A(){return <B/>}",
        "c.tsx": named + part,
      },
      "pass",
    ],
    // Nothing on the server imports it, or only for a type or without a use.
    [{ "c.tsx": named + part }, "pass"],
    [
      {
        "app/page.tsx": "import {A} from '../c';" + page,
        "c.tsx": named + part,
      },
      "pass",
    ],
    [
      {
        "app/page.tsx":
          "import type {A} from '../c';export type B=typeof A;" + page,
        "c.tsx": named + part,
      },
      "pass",
    ],
    [
      {
        "app/page.tsx":
          "export default async function Page(){const {A}=await import('../c');return <A/>}",
        "c.tsx": named + part,
      },
      bad,
    ],
    // The build can drop this branch.
    [
      {
        "app/page.tsx":
          "export default async function Page(){if(process.env.NODE_ENV==='test'){const {A}=await import('../c');return <A/>}return <p/>}",
        "c.tsx": named + part,
      },
      "unknown",
    ],
    // Without a named import the build fails where the code runs.
    [
      {
        "app/page.tsx":
          whole +
          "export default function Page(){const [a]=React.useState(1);return <p>{a}</p>}",
      },
      bad,
    ],
    [
      {
        "app/page.tsx":
          whole +
          "const {useState}=React;export default function Page(){const [a]=useState(1);return <p>{a}</p>}",
      },
      bad,
    ],
    [
      {
        "app/page.tsx":
          whole +
          "export default function Page(){const id=React.useId();return <p>{id}</p>}",
      },
      "pass",
    ],
    [
      {
        "app/page.tsx":
          whole +
          "export default function Page(){if(process.env.X){React.useState(1)}return <p/>}",
      },
      "unknown",
    ],
    [
      {
        "app/page.tsx":
          whole +
          "export default function Page(){if(process.env.X)return null;React.useState(1);return <p/>}",
      },
      "unknown",
    ],
    [
      {
        "app/loading.tsx":
          whole + "export default function L(){React.useState(1);return <p/>}",
      },
      bad,
    ],
    [
      {
        "app/loading.tsx":
          whole +
          "export default function L(){if(process.env.X)return null;React.useState(1);return <p/>}",
      },
      "unknown",
    ],
    // A component that the page certainly renders.
    [
      {
        "app/page.tsx": uses("../c"),
        "c.tsx": whole + "export function A(){React.useState(1);return <p/>}",
      },
      bad,
    ],
    [
      {
        "app/page.tsx":
          whole +
          "function A(){React.useState(1);return <p/>};export default function Page(){return <main><A/></main>}",
      },
      bad,
    ],
    [
      {
        "app/page.tsx": uses("../c"),
        "c.tsx":
          whole +
          "export function A(){return <p/>};export function B(){React.useState(1)}",
      },
      "unknown",
    ],
    [
      {
        "app/page.tsx":
          "import {A,B} from '../c';export default function Page(){return <B><A/></B>}",
        "c.tsx":
          whole +
          "export function A(){React.useState(1);return <p/>};export function B(){return <p/>}",
      },
      "unknown",
    ],
    [
      {
        "app/page.tsx": uses("../c"),
        "c.tsx":
          "'use client';" +
          whole +
          "export function A(){React.useState(1);return <p/>}",
      },
      "pass",
    ],
    // The build drops a declaration that nothing uses, but keeps the exports of an entry.
    [
      {
        "app/page.tsx": uses("../c"),
        "c.tsx": whole + "export const C=React.createContext(1);" + part,
      },
      "unknown",
    ],
    [
      {
        "app/page.tsx": uses("../c"),
        "c.tsx":
          whole + "export default class C extends React.Component{};" + part,
      },
      "unknown",
    ],
    [
      {
        "app/page.tsx": uses("../c"),
        "c.tsx":
          whole +
          "const C=React.createContext(1);export function A(){return <C.Provider value={2}/>}",
      },
      bad,
    ],
    [
      {
        "app/api/route.ts":
          whole +
          "export const C=React.createContext(1);export function GET(){return new Response('')}",
      },
      bad,
    ],
    [
      {
        "app/loading.tsx":
          whole + "export const C=React.createContext(1);" + page,
      },
      bad,
    ],
    // Metadata files, anywhere in the tree or only in its root.
    ...["sitemap.ts", "icon.tsx", "zz/icon2.tsx", "zz/twitter-image.tsx"].map(
      (name) => [
        { ["app/" + name]: named + "export default function M(){}" },
        bad,
      ],
    ),
    [{ "app/robots.ts": named + "export default function M(){}" }, bad],
    ...["lib/robots.ts", "_parts/icon.tsx", "robots2.ts", "sitemap2.ts"].map(
      (name) => [
        { ["app/" + name]: named + "export default function M(){}" },
        "pass",
      ],
    ),
    // Without side effects a bundler leaves a module out that nothing uses.
    ...[
      ["{}", bad],
      ['{"sideEffects":true}', bad],
      ['{"sideEffects":false}', "unknown"],
      ['{"sideEffects":["*.css"]}', "unknown"],
    ].map(([manifest, expected]) => [
      {
        "app/page.tsx": uses("../lib"),
        "lib/package.json": manifest,
        "lib/index.ts": "export {A} from './a';export {B} from './b'",
        "lib/a.tsx": part,
        "lib/b.tsx": named + "export const B=1",
      },
      expected,
    ]),
    ...[
      // The page uses the module itself, through the barrel.
      ["export {A} from './b';export {Z} from './a'", bad],
      ["import {A} from './b';export {A}", bad],
      ["import A from './b';export {A}", bad],
      ["'use client';export {A} from './b'", "pass"],
      // A file that defines what the page uses keeps its own imports.
      ["import {A as B} from './b';export const A=()=>B", bad],
      ["import {A as B} from './b';export {B};export const A=1", "unknown"],
      ["import './b';export const A=1", "unknown"],
    ].map(([index, expected]) => [
      {
        "app/page.tsx": uses("../lib"),
        "lib/package.json": '{"sideEffects":false}',
        "lib/index.ts": index,
        "lib/a.tsx": "export const Z=1",
        "lib/b.tsx": named + part + ";export default A",
      },
      expected,
    ]),
    // Code that a bundler can switch off or never reaches is no certain use.
    ...[
      ["if(process.env.NODE_ENV==='test')B()", "unknown"],
      ["if(typeof window!=='undefined'){B()}", "unknown"],
      ["const off=false;if(off)B()", "unknown"],
      ["const q=process.env.NODE_ENV==='test'?B():1", "unknown"],
      ["if(process.env.NODE_ENV==='production')return <p/>;B()", "unknown"],
      ["if(a)return <p/>;else return null;B()", "unknown"],
      ["if(a&&process.env.NODE_ENV==='test')B()", "unknown"],
      ["return <p/>;B()", "unknown"],
      ["function no(){return false};if(no())B()", "unknown"],
      ["const no=()=>false;if(no())B()", "unknown"],
      ["const f=x=>x.b;if(f(a))B()", bad],
      ["if(a.b())B()", bad],
      ["if(a)B()", bad],
      ["if(a)return null;B()", bad],
      ["const q=a?B():1", bad],
      ["for(const x of a)return x;B()", bad],
      ["if(process.env.NODE_ENV==='test')B();B()", bad],
      ["const later=()=>B();return <p>{typeof later}</p>", bad],
      ["return later();function later(){return B()}", bad],
    ].map(([body, expected]) => [
      {
        "app/page.tsx": `import {A,B} from '../lib';export default function Page({a}){${body};return <A/>}`,
        "lib/package.json": '{"sideEffects":false}',
        "lib/index.ts": "export {A} from './a';export {B} from './b'",
        "lib/a.tsx": part,
        "lib/b.tsx": named + "export const B=()=>1",
      },
      expected,
    ]),
    // Code after a call that never returns.
    ...[
      "notFound()",
      "const x=redirect('/')",
      "leave()",
      "if(a)notFound()",
    ].map((call) => [
      {
        "app/page.tsx":
          whole +
          "import {notFound,redirect} from 'next/navigation';function leave(){redirect('/')}" +
          `export default function Page({a}){${call};const [b]=React.useState(1);return <p>{b}</p>}`,
      },
      "unknown",
    ]),
    [
      {
        "app/page.tsx":
          whole +
          "import {notFound} from 'next/navigation';function C(){React.useState(1);return <p/>}export default function Page(){notFound();return <C/>}",
      },
      "unknown",
    ],
    [
      {
        "app/page.tsx":
          whole +
          "import {notFound} from 'next/navigation';export default function Page(){React.useState(1);notFound()}",
      },
      bad,
    ],
    // Webpack removes these calls when they stand alone.
    ...[
      [whole + "@React.useEffect(()=>{},[]);return <p/>}", "unknown"],
      [whole + "@React.useLayoutEffect(()=>{},[]);return <p/>}", "unknown"],
      [whole + "@return React.useEffect(()=>{}) as any}", "unknown"],
      [whole + "const C=()=>React.useEffect(()=>{});@return <C/>}", "unknown"],
      [whole + "@return React.useInsertionEffect(()=>{}) as any}", bad],
      [whole + "@const x=React.useEffect(()=>{},[]);return <p>{x}</p>}", bad],
      [whole + "@React.useInsertionEffect(()=>{},[]);return <p/>}", bad],
      [
        "import * as React from 'react';@React.useEffect(()=>{},[]);return <p/>}",
        bad,
      ],
      [
        "import * as React from 'react';@React.createContext(1);return <p/>}",
        "unknown",
      ],
    ].map(([text, expected]) => [
      {
        "app/page.tsx": text.replace("@", "export default function Page(){"),
      },
      expected,
    ]),
    // The import alone breaks the build.
    [
      {
        "app/page.tsx":
          "import {useState} from 'react';import {notFound} from 'next/navigation';export default function Page(){notFound();useState(1);return <p/>}",
      },
      bad,
    ],
    [
      {
        "app/page.tsx":
          "export default function Page(){return <p/>;import('../later')}",
        "later.ts": named,
      },
      "unknown",
    ],
    // Another package with the same names.
    [
      {
        "app/page.tsx":
          "import Other from 'other';export default function Page(){Other.useState(1);return <p/>}",
      },
      "pass",
    ],
  ])
    assert.equal(status(files), expected, JSON.stringify(files));
});
test("client hook checks stay inside local server entries", () => {
  const check = (body, pre = "", from = "react") =>
    run({
      "app/page.tsx":
        pre +
        "import {useEffect as fx} from '" +
        from +
        "';export default function Page(){" +
        body +
        "}",
    });
  assert.deepEqual(ids(check("fx(()=>{});return null")), ["NEXT-RSC-001"]);
  for (const r of [
    check("fx(()=>{})", "'use client';"),
    check("fx(()=>{})", "", "other"),
    check("const fx=()=>{};fx()"),
  ])
    assert.deepEqual(ids(r), []);
  // next build refuses the import alone, wherever the file uses the name.
  assert.deepEqual(ids(check("const later=()=>fx(()=>{})")), ["NEXT-RSC-001"]);
  for (const [source, expected] of [
    ["import {useState} from 'react';const [a]=[useState]", 1],
    ["import {createContext as c} from 'react';export const C=c(1)", 1],
    ["import {useRouter,notFound} from 'next/navigation';void useRouter", 1],
    ["import {useId,useMemo} from 'react';void useId;void useMemo", 0],
    // The webpack build drops a name that only a type uses.
    ["import {Component} from 'react';export type C=Component", 0],
    ["import type {Component} from 'react';export type C=Component", 0],
    ["import {type Component} from 'react';export type C=Component", 0],
    ["'use client';import {useState} from 'react';void useState", 0],
  ])
    assert.deepEqual(
      ids(
        run({
          "app/page.tsx":
            source + ";export default function Page(){return <p/>}",
        }),
      ),
      expected ? ["NEXT-RSC-001"] : [],
      source,
    );
  // Through a namespace or another file the build fails where the code runs.
  const all = "import * as React from 'react';";
  const lib = "import {createContext as c,useState,Component} from '../lib';";
  for (const [source, expected] of [
    [all + "export const C=React.createContext(1)", "NEXT-RSC-001"],
    [all + "const C=React.createContext(1)", "unknown"],
    [all + "React.createContext(1)", "unknown"],
    [
      all +
        "const C=React.createContext(1);export default function Page(){return <C.Provider value={2}/>}",
      "NEXT-RSC-001",
    ],
    [all + "class A extends React.Component{};void A", "unknown"],
    [lib + "export const C=c(1)", "NEXT-RSC-001"],
    [lib + "export default class A extends Component{}", "NEXT-RSC-001"],
    [all + "export const later=()=>React.useState(1)", "unknown"],
    [lib + "export const later=()=>useState(1)", "unknown"],
    [all + "export const id=()=>React.useId()", "pass"],
    [all + "export type C=React.Component", "pass"],
  ]) {
    const r = run({
      "lib.ts": "export {createContext,useState,Component} from 'react'",
      "app/page.tsx": source.includes("export default")
        ? source
        : source + ";export default function Page(){return <p/>}",
    });
    const open = r.unknown.some((x) => x.rules?.includes("NEXT-RSC-001"));
    assert.equal(
      ids(r).join() || (open ? "unknown" : "pass"),
      expected,
      source,
    );
  }
  assert.deepEqual(
    ids(
      run({
        "app/page.tsx":
          "import * as React from 'react';export default function Page(){React.useState(1);return <p/>}",
      }),
    ),
    ["NEXT-RSC-001"],
  );
  assert.deepEqual(
    ids(
      run({
        "app/page.tsx": "export {default} from '../comp'",
        "comp.tsx":
          "'use client';import {useEffect} from 'react';export default function C(){useEffect(()=>{})}",
      }),
    ),
    [],
  );
});
test("a plain function in a use server file is reported in the forms that next build rejects", () => {
  // Compared with next build for 15.5.26, 16.3.5 and 16.5.2, with both bundlers.
  const check = (code, version) => {
    const r = run({
      "app/actions.ts": "'use server';" + code,
      "app/page.tsx":
        "import * as a from './actions';export default function Page(){return <p>{typeof a}</p>}",
      "package.json": JSON.stringify({ dependencies: { next: version } }),
      "package-lock.json": JSON.stringify({
        packages: { "node_modules/next": { version } },
      }),
    });
    const open = r.unknown.some((x) => x.rules?.includes("NEXT-ACTION-001"));
    return ids(r).join() || (open ? "unknown" : "pass");
  };
  const bad = "NEXT-ACTION-001";
  for (const [code, next15, next16] of [
    ["export function s(){}", bad, bad],
    ["export const s=()=>{}", bad, bad],
    ["export default (()=>{})", bad, bad],
    ["function s(){};export {s}", "unknown", bad],
    ["const s=()=>{};export {s}", "unknown", bad],
    ["const s=(()=>{});export {s}", "unknown", "unknown"],
    ["export const s=(()=>{})", "unknown", "unknown"],
    [
      "export const s=((f:FormData)=>{}) satisfies Action",
      "unknown",
      "unknown",
    ],
    ["export const s=function(){} as any", "unknown", "unknown"],
    ["export const s=(async()=>{}) as any", "pass", "pass"],
    ["const s=async()=>{};export {s}", "pass", "pass"],
  ])
    assert.deepEqual(
      ["15.5.26", "16.3.5", "16.5.2"].map((v) => check(code, v)),
      [next15, next16, next16],
      code,
    );
});
test("document markup checks only transparent root layouts, including independent route groups", () => {
  const layout = (jsx) =>
    "export default function Layout(){return " + jsx + "}";
  const files = {
    "app/(a)/layout.tsx": layout("<html><body/></html>"),
    "app/(a)/child/layout.tsx": layout("<main/>"),
    "app/(b)/layout.tsx": layout("<html/>"),
    "app/(a)/child/page.tsx": "",
    "app/(b)/b/page.tsx": "",
  };
  const report = run(files);
  assert.deepEqual(ids(report), ["NEXT-LAYOUT-001"]);
  assert.equal(report.findings[0].file, "app/(b)/layout.tsx");
  const maybe = run({ "app/layout.tsx": layout("<Shell/>") });
  assert.deepEqual(ids(maybe), []);
  assert.ok(maybe.unknown.length);
});
test("early scripts require direct ownership and effective props", () => {
  const view = (props) =>
    "import S from 'next/script';export default function View(){return <S " +
    props +
    " />}";
  const code = view("strategy='beforeInteractive'");
  for (const file of [
    "app/page.tsx",
    "pages/home.tsx",
    "app/team/layout.tsx",
  ]) {
    const r = run({
      "app/team/page.tsx": "",
      [file]: code,
      "app/layout.tsx":
        "export default function Root(){return <html><body/></html>}",
    });
    assert.deepEqual(ids(r), ["NEXT-SCRIPT-001"], file);
  }
  for (const [file, src] of [
    ["app/layout.tsx", code],
    ["pages/_document.tsx", code],
    ["app/page.tsx", view("strategy='lazyOnload'")],
    ["app/page.tsx", view("strategy='beforeInteractive' {...options}")],
  ])
    assert.deepEqual(ids(run({ [file]: src })), []);
});
test("conflicting server request options require a direct unshadowed server entry", () => {
  const check = (opts, pre = "", file = "app/page.tsx") =>
    run({
      [file]:
        pre +
        "export default async function Page(){const data=await fetch('/api'," +
        opts +
        ");return null}",
    });
  const bad = "{cache:'no-store',next:{revalidate:10}}";
  assert.deepEqual(ids(check(bad)), ["NEXT-FETCH-001"]);
  for (const r of [
    check(bad, "'use client';"),
    check(bad, "const fetch=()=>{};"),
    check(bad, "", "src/data.ts"),
    check("{cache:'no-store',next:{revalidate:0}}"),
    check("{..." + bad + ",cache:'force-cache'}"),
    check("{..." + bad + ",...runtime()}"),
  ])
    assert.deepEqual(ids(r), []);
});
test("nested option paths and global replacements cannot prove a request conflict", () => {
  const check = (pre, nested) =>
    run({
      "app/page.tsx":
        pre +
        ";export default async function Page(){await fetch('/',{cache:'no-store',next:" +
        nested +
        "});return null}",
    });
  for (const x of ["false", "0", "42", "{revalidate:false}"])
    assert.deepEqual(ids(check("", x)), []);
  for (const pre of [
    "globalThis.fetch=custom",
    "fetch=custom",
    "globalThis['fetch']=custom",
    "import fetch from 'node-fetch'",
  ])
    assert.deepEqual(ids(check(pre, "{revalidate:3}")), [], pre);
});

test("spreads after request options leave earlier positions intact", () => {
  const check = (args) =>
    run({
      "app/page.tsx":
        "export default async function Page(){await fetch(" +
        args +
        ");return null}",
    });
  const opts = "{cache:'no-store',next:{revalidate:4}}";
  assert.deepEqual(ids(check("'/'," + opts + ",...extra")), ["NEXT-FETCH-001"]);
  assert.deepEqual(ids(check("...extra," + opts)), []);
  assert.deepEqual(ids(check("'/',{cache:'no-store'},...extra")), []);
});
test("unsupported handler exits leave uncertainty on the original export only", () => {
  const check = (body) =>
    run({
      "app/route.ts":
        "export function GET(){" +
        body +
        "}export function POST(){return new Response(null)}",
    });
  const before = check("if(flag)return {};return new Response(null)");
  assert.ok(before.unknown.some((x) => x.rules?.includes("NEXT-HANDLER-001")));
  const diff = compare(
    before,
    run({
      "app/route.ts":
        "export function GET(){return {}}export function POST(){return null}",
    }),
  );
  assert.deepEqual(
    diff.uncertain.map((x) => x.rule),
    ["NEXT-HANDLER-001"],
  );
  assert.deepEqual(
    diff.added.map((x) => x.rule),
    ["NEXT-HANDLER-001"],
  );
});
test("the same closure projection feeds server view option factories", () => {
  const check = (n) =>
    run({
      "app/page.tsx": `const make=cache=>revalidate=>({cache,next:{revalidate}})
 const policy=make('no-store')
 export default async function Page(){const r=await fetch('/',policy(${n}));return null}`,
    });
  assert.deepEqual(ids(check("10")), ["NEXT-FETCH-001"]);
  assert.deepEqual(ids(check("0")), []);
  assert.deepEqual(ids(check("runtime()")), []);
});
const routeRuntime = (value, body, extra = {}) =>
  run({
    "app/download/route.ts": `import {load} from '../../io';${value ? "export const runtime=" + value : ""};export async function GET(){${body};return new Response(null)}`,
    "io.ts":
      "import {readFile as read} from 'node:fs/promises';export const load=async()=>await read('example')",
    ...extra,
  });
test("runtime gating follows actual filesystem calls through helpers, aliases and callbacks", () => {
  const edge = routeRuntime("'edge'", "await load()");
  assert.deepEqual(ids(edge), ["NEXT-RUNTIME-001"]);
  assert.equal(edge.findings[0].file, "io.ts");
  for (const body of [
    "const later=()=>load()",
    "if(false)await load()",
    "const load=()=>{};load()",
  ])
    assert.deepEqual(ids(routeRuntime("'edge'", body)), []);
  for (const v of ["", "'nodejs'", "runtimeTarget()"])
    assert.deepEqual(ids(routeRuntime(v, "await load()")), []);
  assert.equal(
    compare(routeRuntime("runtimeTarget()", "await load()"), edge).uncertain
      .length,
    1,
  );
  const maybe = routeRuntime("'edge'", "if(flag)await load()");
  assert.deepEqual(ids(maybe), []);
  assert.ok(maybe.unknown.some((x) => x.rules?.includes("NEXT-RUNTIME-001")));
  const invoke = (code) =>
    run({
      "app/route.ts": `import * as fs from 'node:fs';export const runtime='edge'
 function execute(cb){cb('example')}export function POST(){${code};return new Response(null)}`,
    });
  assert.deepEqual(ids(invoke("execute(fs.readFileSync)")), [
    "NEXT-RUNTIME-001",
  ]);
  assert.deepEqual(ids(invoke("const unused=fs.readFileSync")), []);
});
test("explicit segment runtime conflicts with cache components independently of native calls", () => {
  for (const role of ["page", "layout", "route"]) {
    const check = (decl, mode) =>
      run({
        ["app/" + role + ".ts"]: decl,
        "next.config.ts": "export default {cacheComponents:" + mode + "}",
      });
    for (const v of ["'edge'", "'nodejs'"])
      assert.deepEqual(ids(check("export const runtime=" + v, "true")), [
        "NEXT-RUNTIME-002",
      ]);
    assert.deepEqual(ids(check("export type runtime='edge'", "true")), []);
    assert.deepEqual(ids(check("export const runtime='edge'", "false")), []);
  }
  assert.deepEqual(
    ids(
      routeRuntime("'edge'", "await load()", {
        "next.config.ts": "export default {cacheComponents:true}",
      }),
    ),
    ["NEXT-RUNTIME-002"],
  );
});
test("filesystem callback execution requires a populated literal and a reachable callback body", () => {
  const read = (body) => routeRuntime("'edge'", body);
  for (const body of [
    "[1].map(()=>load())",
    "[true].forEach(ok=>{if(ok)load()})",
  ])
    assert.deepEqual(ids(read(body)), ["NEXT-RUNTIME-001"], body);
  for (const body of [
    "[].map(()=>load())",
    "[,,].forEach(()=>load())",
    "[false].map(ok=>{if(ok)load()})",
    "values.map(()=>load())",
    "[1].map(()=>()=>load())",
  ])
    assert.deepEqual(ids(read(body)), [], body);
});
test("only static group collisions within the active root are proven", () => {
  const a = { "app/(a)/items/page.tsx": "" };
  assert.deepEqual(ids(run({ ...a, "app/(b)/items/page.tsx": "" })), [
    "NEXT-GROUP-001",
  ]);
  for (const file of [
    "src/app/(b)/items/page.tsx",
    "app/@team/items/page.tsx",
    "app/(b)/[items]/page.tsx",
    "app/(.)items/page.tsx",
  ])
    assert.deepEqual(ids(run({ ...a, [file]: "" })), []);
});
test("slot failures require a concrete unmatched sibling, selected extensions and a parent layout", () => {
  const root = {
    "app/layout.tsx":
      "export default function L(){return <html><body/></html>}",
    "app/@info/page.tsx": "",
  };
  const base = { ...root, "app/settings/page.tsx": "" };
  assert.deepEqual(ids(run(base)), ["NEXT-SLOT-001"]);
  for (const more of [
    "app/@info/default.js",
    "app/@info/settings/page.tsx",
    "app/@info/[id]/page.tsx",
    "app/@info/(g)/settings/page.tsx",
    "app/@info/[...rest]/page.tsx",
  ])
    assert.deepEqual(ids(run({ ...base, [more]: "" })), []);
  assert.deepEqual(ids(run(root)), []);
  for (const [sub, to] of [
    ["app/", "app/[...a]/"],
    ["@info", "@children"],
  ])
    assert.deepEqual(
      ids(
        run(
          Object.fromEntries(
            Object.entries(base).map(([k, v]) => [k.replace(sub, to), v]),
          ),
        ),
      ),
      [],
    );
  assert.deepEqual(
    ids(
      run({
        ...base,
        "next.config.ts": "export default {pageExtensions:['js']}",
      }),
    ),
    [],
  );
});
test("only direct global error markup is checked as an independent document", () => {
  const source = (jsx) =>
    "'use client';export default function E(){return " + jsx + "}";
  assert.deepEqual(ids(run({ "app/global-error.tsx": source("<main/>") })), [
    "NEXT-FILE-002",
  ]);
  for (const jsx of ["<html><body/></html>", "<Wrapper/>"])
    assert.deepEqual(ids(run({ "app/global-error.tsx": source(jsx) })), []);
  assert.deepEqual(ids(run({ "app/error.tsx": source("<div/>") })), []);
});
test("rendered fallback facts and optional hook exports follow imported identities", () => {
  const report = run({
    "app/page.tsx":
      "import {Suspense as S} from 'react';export default function P(){return <S fallback={null}><Child/></S>}",
    "instrumentation.ts": "export {start as register} from './lib'",
    "lib.ts": "export function start(){}",
  });
  assert.deepEqual(
    report.map
      .filter((x) => x.kind === "entryHook")
      .map((x) => x.status)
      .sort(),
    ["absent", "callable"],
  );
  assert.equal(
    report.map.find((x) => x.kind === "renderBoundary")?.status,
    "specified",
  );
  assert.deepEqual(ids(report), []);
});
test("slot matching uses relative public paths below the declaring layout", () => {
  const base = { "app/(g)/p/layout.tsx": "", "app/(g)/p/@info/page.tsx": "" };
  const other = { "app/(g)/p/(group)/settings/account/page.tsx": "" };
  for (const child of [
    other,
    { "app/(g)/p/@aux/settings/account/page.tsx": "" },
  ]) {
    const missing = run({ ...base, ...child });
    assert.deepEqual(ids(missing), ["NEXT-SLOT-001"]);
    assert.ok(
      missing.findings[0].related.some((x) => x.file === Object.keys(child)[0]),
    );
    for (const file of [
      "app/(g)/p/@info/default.tsx",
      "app/(g)/p/@info/(ok)/settings/account/page.tsx",
      "app/(g)/p/@info/[...rest]/page.tsx",
    ])
      assert.deepEqual(ids(run({ ...base, ...child, [file]: "" })), []);
  }
  const unclear = run({
    ...base,
    ...other,
    "app/(g)/p/@info/[id]/page.tsx": "",
  });
  assert.equal(
    compare(unclear, run({ ...base, ...other })).uncertain.length,
    1,
  );
  assert.deepEqual(
    ids(run({ ...base, "app/(other)/p/deep/page.tsx": "" })),
    [],
  );
});

test("a condition on a recursive function needs few steps", () => {
  const calls = (name, n) =>
    Array.from({ length: n }, (_, i) => `${name}(n.c${i})`).join("+");
  for (const n of [2, 3, 4, 5])
    for (const code of [
      `function area(n){if(n.leaf)return n.size;return ${calls("area", n)}}`,
      `const area=(n)=>n?${calls("area", n)}:0;`,
      `function area(n){return ${calls("other", n)}}function other(n){return ${calls("area", n)}}`,
    ]) {
      const report = analyze(
        {
          "package.json": '{"dependencies":{"next":"16.5.2"}}',
          "package-lock.json":
            '{"packages":{"node_modules/next":{"version":"16.5.2"}}}',
          "app/page.tsx":
            "import {r} from '../lib/area';export default function P(){return <p>{r({})}</p>}",
          "lib/area.ts": `import {log} from './log';${code}export function r(n){if(area(n)>10)return log(n.name)}`,
          "lib/log.ts": "export const log=(x)=>x",
        },
        [pack],
        { budget: 5_000 },
      );
      assert.deepEqual(report.findings, []);
      assert.equal(report.bindings.length, 1);
    }
});
