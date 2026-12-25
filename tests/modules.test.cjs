const { test } = require("node:test");
const assert = require("node:assert/strict");
const { loadPacks, parsePack } = require("../.build/pack");
const { analyze, compare } = require("../.build/engine");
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
const ids = (r) => r.findings.map((x) => x.rule).sort();
const action = "'use server';export async function save(){}";
const page =
  "import {save} from '../bridge';export default function Page(){return save()}";
const graph = {
  "app/page.tsx": page,
  "bridge.ts": "export {save} from './actions'",
  "actions.ts": action,
};
test("reachable server-only module forbids runtime literals through a barrel but preserves types", () => {
  const good = run({
    ...graph,
    "actions.ts":
      action + ';export type Foo=string;export type {Thing} from "./types"',
  });
  assert.deepEqual(good.findings, []);
  assert.deepEqual(good.unknown, []);
  const bad = run({
    ...graph,
    "actions.ts": action + ";\nexport const answer=42",
  });
  assert.deepEqual(ids(bad), ["NEXT-ACTION-001"]);
  assert.equal(bad.findings[0].line, 2);
  assert.equal(compare(good, bad).added[0].file, "actions.ts");
  assert.deepEqual(
    bad.map
      .filter((m) => m.kind === "import")
      .map((x) => x.key)
      .sort(),
    ["actions.ts", "bridge.ts"],
  );
});
test("re-export terminal declarations are traced and wrappers stay uncertain", () => {
  const use = (src) =>
    run({
      ...graph,
      "actions.ts": "'use server';export {f as save} from './impl'",
      "impl.ts": src,
    });
  const a = use("export async function f(){}");
  const b = use("export function f(){}");
  assert.deepEqual(a.findings, []);
  assert.deepEqual(ids(b), ["NEXT-ACTION-001"]);
  assert.equal(b.findings[0].related[0].file, "impl.ts");
  assert.equal(compare(a, b).added.length, 1);
  const opaque = use("export const f=wrap(async()=>{})");
  assert.deepEqual(opaque.findings, []);
  assert.ok(opaque.unknown.some((x) => x.rules?.includes("NEXT-ACTION-001")));
  assert.equal(compare(opaque, b).uncertain.length, 1);
});
test("inactive, unused, erased, shadowed and proxy-only edges never activate a module contract", () => {
  const bad = "'use server';export const save=42";
  for (const src of [
    "import type {save} from '../actions';type T=typeof save",
    "import {save} from '../actions';type T=typeof save",
    "import {save} from '../actions';function f(save){return save}",
    "export type {save} from '../actions'",
    "export {type save} from '../actions'",
    "export default function Page(){}",
  ]) {
    const r = run({
      "app/page.tsx": src,
      "src/app/page.tsx": page,
      "bridge.ts": graph["bridge.ts"],
      "proxy.ts": page,
      "actions.ts": bad,
    });
    assert.deepEqual(ids(r), [], src);
  }
});
test("diamond paths and circular imports do not multiply reports", () => {
  const r = run({
    ...graph,
    "app/other/page.tsx": "import '../../actions'",
    "actions.ts": "'use server';import './bridge';export const save=42",
  });
  assert.deepEqual(ids(r), ["NEXT-ACTION-001"]);
});
test("cache contracts depend on effective settings and separate module exports from inline functions", () => {
  const check = (value, source) =>
    run({
      "next.config.ts": "export default {cacheComponents:" + value + "}",
      "app/page.tsx": source,
    });
  const inline =
    "function read(){'use cache';return 1} export default async function Page(){return read()}";
  assert.deepEqual(ids(check("true", inline)), ["NEXT-CACHE-001"]);
  assert.deepEqual(ids(check("false", inline)), []);
  assert.deepEqual(
    ids(check("true", inline.replace("function read", "async function read"))),
    [],
  );
  const unknown = check("runtime()", inline);
  assert.deepEqual(ids(unknown), []);
  assert.ok(unknown.unknown.length);
  assert.deepEqual(
    ids(
      check("true", "'use cache';export const Page=()=>1;function helper(){}"),
    ),
    ["NEXT-CACHE-001"],
  );
  assert.deepEqual(
    ids(
      check(
        "true",
        "'use cache';export async function f(){};function helper(){}",
      ),
    ),
    [],
  );
});
test("error boundaries distinguish client declarations, unrelated roles and opaque re-exports", () => {
  const code = "export default function Error(){return null}";
  for (const name of ["error", "global-error"]) {
    const file = "app/" + name + ".tsx";
    assert.deepEqual(ids(run({ [file]: code })), ["NEXT-FILE-001"]);
    assert.deepEqual(ids(run({ [file]: "'use client';" + code })), []);
    const re = run({
      [file]: "export {default} from './impl'",
      "app/impl.tsx": "'use client';" + code,
    });
    assert.deepEqual(ids(re), []);
    assert.deepEqual(re.unknown, []);
    const wrapped = run({ [file]: "export default wrapper(Impl)" });
    assert.deepEqual(ids(wrapped), []);
    assert.ok(wrapped.unknown.length);
  }
  assert.deepEqual(
    ids(run({ "app/loading.tsx": code, "app/_hidden/error.tsx": code })),
    [],
  );
});
test("client metadata checks preserve erased exports and accept server parents with client children", () => {
  for (const filename of ["app/page.tsx", "app/layout.tsx"]) {
    const src = "export const metadata={}";
    assert.deepEqual(ids(run({ [filename]: "'use client';" + src })), [
      "NEXT-CLIENT-001",
    ]);
    assert.deepEqual(
      ids(run({ [filename]: "'use client';export type metadata=string" })),
      [],
    );
    assert.deepEqual(
      ids(
        run({
          [filename]:
            "import Child from './child';" +
            src +
            ";export default function Page(){return <Child/>}",
          "app/child.tsx": "'use client';export default function Child(){}",
        }),
      ),
      [],
    );
  }
});
test("all behavior including directive spelling is supplied by the pack", () => {
  const graph = {
    roles: ["layout"],
    contracts: [{ ...pack.files.graph.contracts[0], directive: "use demo" }],
  };
  // The synthetic graph removes the cache contract and replaces the directive.
  const p = parsePack({
    ...pack,
    verifiedReleases: undefined,
    files: { ...pack.files, graph },
  });
  assert.deepEqual(
    ids(run({ "app/layout.tsx": "'use demo';export const data=3" }, p)),
    ["NEXT-ACTION-001"],
  );
  assert.deepEqual(
    ids(run({ "app/layout.tsx": "'use server';export const data=3" }, p)),
    [],
  );
});
test("import then export and side-effect edges retain the import location", () => {
  const bridge = "import {save} from './actions';export { save }";
  const r = run({
    ...graph,
    "bridge.ts": bridge,
    "actions.ts": action + ";export const invalid=42",
  });
  assert.deepEqual(ids(r), ["NEXT-ACTION-001"]);
  assert.ok(
    r.map.some(
      (x) => x.kind === "import" && x.file === "bridge.ts" && x.line === 1,
    ),
  );
  const absent = run({ "app/page.tsx": "import '../missing'" });
  assert.ok(absent.unknown.some((x) => x.rules?.includes("NEXT-ACTION-001")));
  assert.deepEqual(ids(absent), []);
});
test("uncertain export in another action file does not mask a proven edit", () => {
  const files = {
    ...graph,
    "app/layout.tsx": "import '../other'",
    "other.ts": "'use server';export const fn=wrapped()",
  };
  const a = run(files),
    b = run({ ...files, "actions.ts": action + ";export const invalid=42" });
  assert.equal(compare(a, b).added.length, 1);
  assert.equal(a.unknown[0].partition, "other.ts");
});
test("dynamic entry return contracts preserve empty lists outside the enabled mode", () => {
  const check = (expr, flag = "false") =>
    run({
      "app/[id]/page.tsx":
        "export async function generateStaticParams(){return " + expr + "}",
      "next.config.ts": "export default {cacheComponents:" + flag + "}",
    });
  assert.deepEqual(ids(check("[]")), []);
  assert.deepEqual(ids(check("[]", "true")), ["NEXT-RENDER-001"]);
  assert.deepEqual(ids(check('[{id:"1"}]', "true")), []);
  for (const v of ["null", "undefined", "false", "{}"])
    assert.deepEqual(ids(check(v)), ["NEXT-RENDER-001"]);
  for (const x of [check("fetchData()"), check("[]", "enabled()")]) {
    assert.deepEqual(ids(x), []);
    assert.ok(x.unknown.length);
  }
  assert.deepEqual(
    ids(
      run({
        "app/page.tsx": "export function generateStaticParams(){return {}}",
      }),
    ),
    [],
  );
});
test("route invocation crosses a barrel and a second helper and points back to the route", () => {
  const files = {
    "app/items/route.ts":
      "import {clear} from '../../bridge';export async function POST(){await clear()}",
    "bridge.ts": "export {invalidate as clear} from './helpers'",
    "helpers.ts":
      "import {updateTag as update} from 'next/cache';export function invalidate(){call()} function call(){update('items')}",
  };
  const r = run(files);
  assert.deepEqual(ids(r), ["NEXT-ISR-001"]);
  assert.equal(r.findings[0].file, "helpers.ts");
  assert.equal(r.findings[0].related[0].file, "app/items/route.ts");
  assert.equal(r.map.find((x) => x.kind === "invocation").facts.depth, 3);
  const valid = run({
    ...files,
    "helpers.ts": files["helpers.ts"].replace("updateTag", "revalidateTag"),
  });
  assert.equal(compare(valid, r).added.length, 1);
});
test("nested callbacks, shadowing, recursive calls, dead statements and unrelated functions are not invocation evidence", () => {
  for (const body of [
    "if(false)update('x')",
    "return null;update('x')",
    "const later=()=>update('x')",
    "function update(){};update('x')",
    "POST()",
  ]) {
    const r = run({
      "app/route.ts":
        "import {updateTag as update} from 'next/cache';export function POST(){" +
        body +
        "} function unused(){update('x')}",
    });
    assert.deepEqual(ids(r), [], body);
  }
});
test("async projections follow helper returns and preserve rejection and shadowing gaps", () => {
  const check = (src) =>
    run({
      "app/[id]/page.ts": src,
      "next.config.ts": "export default {cacheComponents:true}",
    });
  const body =
    "export async function generateStaticParams(){const a=await get();return a}";
  assert.deepEqual(
    ids(check(body + ";async function get(){return Promise.resolve([])}")),
    ["NEXT-RENDER-001"],
  );
  for (const value of [
    "Promise.reject('no')",
    "Promise.all([unknown()])",
    "{then(){}}",
    "external()",
  ]) {
    const r = check(body + ";async function get(){return " + value + "}");
    assert.deepEqual(ids(r), []);
    assert.ok(r.unknown.length);
  }
  const shadow = check(
    "const Promise=provider();export async function generateStaticParams(){return Promise.resolve([])}",
  );
  assert.ok(shadow.unknown.length);
  assert.deepEqual(ids(shadow), []);
});
test("callback execution follows actual arguments through aliases and multiple calls", () => {
  const check = (body) =>
    run({
      "app/route.ts": `import {updateTag as update,revalidateTag as other} from "next/cache"
 import {dispatch as run} from '../helper'
 export function POST(){${body}}`,
      "helper.ts":
        "export function dispatch(fn,enabled=true){const alias=fn;if(enabled)alias('tag')}",
    });
  for (const body of [
    "run(other);run(update)",
    "run(()=>update('x'))",
    "const action=update;run(action,true)",
    "run(update,false);run(update,true)",
  ]) {
    const r = check(body);
    assert.deepEqual(ids(r), ["NEXT-ISR-001"], body);
    assert.deepEqual(
      r.unknown.map((x) => x.rules),
      [["NEXT-HANDLER-001"]],
    );
  }
  for (const body of [
    "run(other)",
    "run(update,false)",
    "run(()=>update('x'),false)",
    "const f=()=>update('x')",
    "return;run(update)",
  ])
    assert.deepEqual(ids(check(body)), [], body);
  const maybe = check("run(update,condition)");
  assert.deepEqual(ids(maybe), []);
  assert.deepEqual(maybe.unknown.flatMap((x) => x.rules).sort(), [
    "NEXT-HANDLER-001",
    "NEXT-ISR-001",
  ]);
  assert.equal(compare(maybe, check("run(update)")).uncertain.length, 1);
});
test("branch exits and short circuits distinguish reachable from conditional effects", () => {
  const check = (body) =>
    run({
      "app/route.ts":
        "import {updateTag as update} from 'next/cache';export function POST(){" +
        body +
        "}",
    });
  for (const body of [
    "if(false)return;update('x')",
    "true&&update('x')",
    "return false?null:update('x')",
  ])
    assert.deepEqual(ids(check(body)), ["NEXT-ISR-001"]);
  assert.deepEqual(ids(check("return false?update('x'):null")), [
    "NEXT-HANDLER-001",
  ]);
  for (const body of ["if(true)throw Error();update('x')", "true||update('x')"])
    assert.deepEqual(ids(check(body)), []);
  for (const body of [
    "if(flag)return;update('x')",
    "flag&&update('x')",
    "if(flag)update('x')",
  ]) {
    const r = check(body);
    assert.deepEqual(ids(r), []);
    assert.ok(r.unknown.length);
  }
});
test("literal dynamic import and barrel preserve runtime reachability, erased stars stay erased", () => {
  const r = run({
    "app/page.tsx":
      "export default async function Page(){const acts=await import('../bridge');return acts.save()}",
    "bridge.ts": "export * from './actions'",
    "actions.ts": action + ";export const bad=3",
  });
  assert.ok(
    r.map.some(
      (x) =>
        x.kind === "import" && x.status === "dynamic" && x.key === "bridge.ts",
    ),
  );
  assert.deepEqual(ids(r), ["NEXT-ACTION-001"]);
  const erased = run({
    "app/page.tsx": "export type * from '../actions'",
    "actions.ts": action + ";export const bad=3",
  });
  assert.deepEqual(ids(erased), []);
  const inactive = run({
    "app/page.tsx": "function unused(){return import('../actions')}",
    "actions.ts": action + ";export const bad=3",
  });
  assert.ok(inactive.map.some((x) => x.status === "conditional"));
  assert.deepEqual(ids(inactive), []);
  const missing = run({
    "app/page.tsx": "export default function Page(){return import(path)}",
  });
  assert.ok(missing.unknown.length);
  assert.deepEqual(ids(missing), []);
});
test("static stars include explicit runtime exports, drop default and keep ambiguous collisions uncertain", () => {
  const base = {
    "pages/[id].ts": "export * from '../values'",
    "values.ts": "export default 1;export function getStaticPaths(){}",
  };
  const a = run(base);
  assert.deepEqual(ids(a), ["NEXT-PAGES-001"]);
  assert.deepEqual(a.map.find((x) => x.key === "pagesPage").facts.exports, [
    "getStaticPaths",
  ]);
  const b = run({
    ...base,
    "pages/[id].ts": base["pages/[id].ts"] + ";export * from '../other'",
    "other.ts": "export function getStaticPaths(){}",
  });
  assert.deepEqual(ids(b), []);
  assert.ok(b.unknown.length);
});
test("conditional calls in one route export only weaken that entry", () => {
  const page = (get, post) =>
    run({
      "app/route.ts": `import {updateTag} from 'next/cache'
 export function GET(){${get}}
 export function POST(){${post}}`,
    });
  const call = "updateTag('tag')";
  const diff = compare(page("if(flag)" + call, ""), page(call, call));
  assert.equal(diff.added.length, 1);
  assert.match(diff.added[0].subject, /POST/);
  assert.equal(diff.uncertain.length, 1);
  assert.match(diff.uncertain[0].subject, /GET/);
});
test("the condition is evaluated before the selected branch", () => {
  for (const body of [
    "if(update('x'))return",
    "return update('x')?1:0",
    "update('x')||other()",
  ]) {
    const r = run({
      "app/route.ts": `import {updateTag as update} from 'next/cache';export function POST(){${body}}`,
    });
    assert.deepEqual(ids(r), ["NEXT-ISR-001"]);
  }
});
test("helper throws and actual default arguments affect dispatch certainty", () => {
  const inspect = (body) =>
    run({
      "app/route.ts": `import {updateTag as update} from 'next/cache'
 function stop(){throw Error('stop')}
 function call(fn=update){fn('x')}
 export function POST(){${body}}`,
    });
  assert.deepEqual(ids(inspect("stop();update('x')")), []);
  assert.deepEqual(ids(inspect("call(undefined)")), ["NEXT-ISR-001"]);
  assert.deepEqual(ids(inspect("const undefined=()=>{};call(undefined)")), []);
  assert.deepEqual(ids(inspect("update('x')===true")), ["NEXT-ISR-001"]);
});
test("shared acyclic export paths do not exhaust the traversal budget", () => {
  const files = {
    "pages/[id].ts": "export * from '../n0'",
    "n12.ts": "export function getStaticPaths(){}",
  };
  for (let i = 0; i < 12; i++) {
    files["n" + i + ".ts"] = `export * from './l${i}';export * from './r${i}'`;
    files["l" + i + ".ts"] = files["r" + i + ".ts"] =
      `export * from './n${i + 1}'`;
  }
  const result = analyze(
    {
      "package.json": '{"dependencies":{"next":"16.5.2"}}',
      "package-lock.json":
        '{"packages":{"node_modules/next":{"version":"16.5.2"}}}',
      ...files,
    },
    [pack],
    { budget: 15000 },
  );
  assert.deepEqual(ids(result), ["NEXT-PAGES-001"]);
});
test("callback default recursion and branch-dependent exits cannot prove a later call", () => {
  const check = (body) =>
    run({
      "app/route.ts": `import {updateTag as update} from 'next/cache'
 function recursive(x=recursive()){}
 function guarded(){if(flag)throw Error()}
 async function reject(){throw Error()}
 export async function POST(){${body}}`,
    });
  for (const body of [
    "recursive();update('x')",
    "guarded();update('x')",
    "try{guarded()}catch{return}update('x')",
  ]) {
    const r = check(body);
    assert.deepEqual(ids(r), [], body);
    assert.ok(r.unknown.length, body);
  }
  assert.deepEqual(ids(check("return false??update('x')")), [
    "NEXT-HANDLER-001",
  ]);
  for (const body of [
    "await reject();update('x')",
    "function fail(){throw Error()} update(fail())",
  ])
    assert.deepEqual(ids(check(body)), [], body);
  for (const body of [
    "reject();update('x')",
    "return null??update('x')",
    "function use(cb,fire=cb('x')){} use(update)",
  ])
    assert.deepEqual(ids(check(body)), ["NEXT-ISR-001"], body);
});
test("external and asset lazy imports cannot hide a proven action edit", () => {
  for (const edge of [
    "import('pkg')",
    "import('./styles.css')",
    "import('./icon.svg')",
  ]) {
    const input = (value) =>
      run({ ...graph, "app/page.tsx": page + ";" + edge, "actions.ts": value });
    const diff = compare(
      input(action),
      input("'use server';export function save(){}"),
    );
    assert.deepEqual(
      diff.added.map((f) => f.rule),
      ["NEXT-ACTION-001"],
      edge,
    );
  }
});
test("direct exported arrow imports activate checks and conditional subgraphs retain local gaps", () => {
  const load = (src) =>
    run({
      "app/page.tsx": src,
      "bridge.ts": graph["bridge.ts"],
      "actions.ts": "'use server';export function save(){}",
    });
  const a = load("export const load=()=>import('../bridge')");
  const b = load("export function load(){return import('../bridge')}");
  assert.deepEqual(ids(a), ["NEXT-ACTION-001"]);
  assert.deepEqual(compare(a, b).added, []);
  const maybe = load("function unused(){return import('../bridge')}");
  assert.deepEqual(ids(maybe), []);
  assert.equal(compare(maybe, b).uncertain.length, 1);
  const both = load(
    "function unused(){return import('../bridge')} export default async function Page(){return (await import('../bridge')).save()}",
  );
  assert.deepEqual(ids(both), ["NEXT-ACTION-001"]);
  assert.ok(!both.unknown.some((x) => x.partition === "actions.ts"));
});
test("returned imported functions require a proven invocation and a unique synchronous result", () => {
  const check = (body) =>
    run({
      "app/route.ts": `import {updateTag as update,revalidateTag as other} from 'next/cache'
 function get(){return update}
 function pass(fn){return fn}
 function uncertain(){if(flag)return other;return update}
 export function POST(){${body}}`,
    });
  for (const body of [
    "get()('x')",
    "pass(update)('tag')",
    "const go=pass(update);go('tag')",
  ])
    assert.deepEqual(ids(check(body)), ["NEXT-ISR-001"], body);
  for (const body of ["get()", "pass(other)('tag')", "pass(update)"])
    assert.deepEqual(ids(check(body)), [], body);
  const maybe = check("uncertain()('tag')");
  assert.deepEqual(ids(maybe), []);
  assert.ok(maybe.unknown.some((x) => x.rules?.includes("NEXT-ISR-001")));
});
