const { test } = require("node:test");
const assert = require("node:assert/strict");
const { analyze, compare, verify } = require("../.build/engine");
const { loadPacks, parsePack } = require("../.build/pack");
const packs = loadPacks("packs");
const base = {
  "package.json": JSON.stringify({
    dependencies: {
      "@nestjs/common": "^12",
      "@nestjs/core": "^12",
      next: "^16",
    },
  }),
  "package-lock.json": JSON.stringify({
    lockfileVersion: 3,
    packages: {
      "node_modules/@nestjs/common": { version: "12.7.2" },
      "node_modules/@nestjs/core": { version: "12.7.2" },
      "node_modules/next": { version: "16.5.2" },
    },
  }),
};
const run = (extra, options = {}) =>
  analyze({ ...base, ...extra }, packs, options);
// Only the same code. similar-methods.test.cjs covers close code.
const delta = (a, b) => {
  const diff = compare(run(a), run(b));
  return { ...diff, reuse: diff.reuse.filter((x) => x.similarity === 1) };
};
const app = (
  providers = 'Users, {provide: k("USERS"), useValue: {}}',
  key = "k()",
  more = "",
) => ({
  "tokens.ts":
    "export function getServiceToken(name='USERS'){const suffix='SERVICE';return `${name}_${suffix}`} export function other(){return 'OTHER'}",
  "index.ts": "export {getServiceToken as serviceKey} from './tokens'",
  "main.ts": `import {Injectable, Inject as I, Module, Optional} from '@nestjs/common'
 import {NestFactory} from '@nestjs/core'
 import {serviceKey as k} from './index'
 @Injectable() class Users { constructor(${more} @I(${key}) private service: Users) {} }
 @Module({providers:[${providers}]}) class Root{}
 NestFactory.create(Root)`,
});
test("helper defaults, renamed exports and provider removal", () => {
  const before = run(app());
  assert.deepEqual(before.findings, []);
  assert.ok(
    before.map.some(
      (x) =>
        x.key === "string:USERS_SERVICE" &&
        x.kind === "lookup" &&
        x.status === "resolved",
    ),
  );
  const diff = compare(before, run(app("Users")));
  assert.deepEqual(
    diff.added.map((f) => [f.rule, f.file, f.line]),
    [["NEST-DI-006", "main.ts", 4]],
  );
  assert.match(diff.added[0].message, /USERS_SERVICE/);
});
test("explicit key overrides type, self requires actual token", () => {
  assert.equal(run(app("Users", "Users")).findings[0].rule, "NEST-DI-009");
  assert.equal(run(app("Users", "k()", "@Optional()")).findings.length, 0);
});
test("dynamic, type-only, shadowed and cyclic values cannot prove absence", () => {
  for (const key of ["runtime()", "x", "k()"]) {
    const src = app("Users", key);
    if (key === "x") src["main.ts"] += "\nconst x=x";
    if (key === "k()")
      src["main.ts"] = src["main.ts"].replace(
        "import {serviceKey",
        "import type {serviceKey",
      );
    const report = run(src);
    assert.deepEqual(report.findings, []);
    assert.ok(report.unknown.length);
  }
});
test("redirecting a barrel invalidates an unchanged caller", () => {
  const a = app('Users, {provide:"USERS_SERVICE",useValue:1}');
  const b = {
    ...a,
    "index.ts": "export {other as serviceKey} from './tokens'",
  };
  assert.equal(delta(a, b).added[0].rule, "NEST-DI-006");
});
test("framework origins and invalid collection membership", () => {
  const src = app();
  src["main.ts"] = src["main.ts"].replace(
    "providers:[",
    "imports:[Users],providers:[",
  );
  assert.equal(run(src).findings[0].rule, "NEST-MOD-001");
  src["main.ts"] = src["main.ts"].replace("@nestjs/common", "lookalike");
  assert.equal(run(src).findings.length, 0);
});
test("ownership, shifts, custom extensions, unknown configuration and inactive roots", () => {
  const a = { "app/items/page.tsx": "export default function Page(){}" };
  const b = {
    ...a,
    "app/items/route.ts": "export function GET(){return new Response(null)}",
  };
  const f = delta(a, b).added[0];
  assert.deepEqual(
    [f.file, f.line, f.rule],
    ["app/items/route.ts", 1, "NEXT-APP-001"],
  );
  assert.equal(
    delta(b, { ...b, "app/items/route.ts": "\n" + b["app/items/route.ts"] })
      .added.length,
    0,
  );
  assert.equal(
    run({ ...b, "next.config.ts": "export default {pageExtensions:['jsx']}" })
      .findings.length,
    0,
  );
  const unknown = run({ ...b, "next.config.ts": "export default configure()" });
  assert.ok(unknown.unknown.length);
  // The default file names are only an assumption here, so this cannot block.
  assert.deepEqual(
    unknown.findings.map((f) => [f.rule, f.file, f.advisory]),
    [["NEXT-APP-001", "app/items/route.ts", true]],
  );
  assert.match(unknown.findings[0].message, /assumes the default/);
  const named = "export default configure({pageExtensions:['jsx']})";
  assert.deepEqual(run({ ...b, "next.config.ts": named }).findings, []);
  assert.equal(run({ ...a, "src/app/items/route.ts": "" }).findings.length, 0);
});
test("consumer separation and missing release evidence", () => {
  const x = { ...base, "app/page.tsx": "", "other/app/route.ts": "" };
  for (const [k, v] of Object.entries(base)) x["other/" + k] = v;
  assert.deepEqual(run(x).findings, []);
  delete x["package-lock.json"];
  assert.ok(analyze(x, packs, {}).unknown.length);
  assert.throws(() => analyze(base, [], { required: ["absent"] }), /absent/);
});
test("strict pack validation, coverage identity, budget", () => {
  assert.throws(() => parsePack({ ...packs[0], run: "some script" }));
  assert.throws(() => verify(["a", "b"], ["a", "a"]));
  assert.throws(() => run(app(), { budget: 1 }), /budget/);
});
test("a package that cannot be analyzed is reported and does not stop the others", () => {
  const files = {
    "package.json": '{"workspaces":["packages/*"]}',
    "packages/a/package.json": '{"name":"a"}',
    "packages/a/index.ts": "export const a = 1;\n",
    "packages/a/deep.ts":
      "export const d = " + "(".repeat(20000) + "1" + ")".repeat(20000) + ";\n",
    "packages/b/package.json": '{"name":"b"}',
    "packages/b/index.ts": "export const b = 1;\n",
  };
  const stopped = (r) => r.unknown.filter((x) => x.stopped);
  assert.throws(() => analyze(files, [], {}), RangeError);
  const deep = analyze(files, [], { partial: true });
  assert.deepEqual(
    stopped(deep).map((x) => [x.consumer, x.file, x.reason]),
    [
      [
        "packages/a",
        "packages/a/deep.ts",
        "File not checked: too deeply nested",
      ],
    ],
  );
  assert.deepEqual(deep.inputs.map((x) => x.consumer).sort(), [
    "",
    "packages/a",
    "packages/b",
  ]);
  delete files["packages/a/deep.ts"];
  const budget = analyze(files, [], { partial: true, budget: 1 });
  assert.deepEqual(
    [...new Set(stopped(budget).map((x) => x.reason))],
    ["Package not checked: Analysis budget exceeded"],
  );
  assert.deepEqual(stopped(analyze(files, [], { partial: true })), []);
});
test("a manifest, compiler setting or lock file that is not valid JSON stops one package at most", () => {
  const conflict = '{\n<<<<<<< HEAD\n"a": 1,\n=======\n"a": 2,\n>>>>>>> x\n}';
  const files = {
    ...base,
    "app/items/page.tsx": "",
    "app/items/route.ts": "",
    "sub/package.json": '{"name":"sub"}',
    "sub/a.ts": "",
  };
  const stopped = (r) =>
    r.unknown.filter((x) => x.stopped).map((x) => [x.consumer, x.reason]);
  for (const text of [conflict, "", "null", "[]"]) {
    const broken = { ...files, "sub/package.json": text };
    const report = analyze(broken, packs, { partial: true });
    assert.deepEqual(stopped(report), [
      ["sub", "Package not checked: package.json is not valid JSON"],
    ]);
    // The other package keeps its blocking result.
    assert.deepEqual(
      report.findings.map((f) => [f.rule, f.advisory]),
      [["NEXT-APP-001", undefined]],
    );
    assert.throws(() => analyze(broken, packs, {}), /not valid JSON/);
  }
  const settings = analyze({ ...files, "sub/tsconfig.json": conflict }, packs, {
    partial: true,
  });
  assert.deepEqual(stopped(settings), [
    ["sub", "Package not checked: sub/tsconfig.json is not valid JSON"],
  ]);
  assert.equal(settings.findings.length, 1);
  const lock = analyze({ ...files, "package-lock.json": conflict }, packs, {});
  assert.deepEqual(lock.findings, []);
  assert.ok(
    lock.unknown.some((x) => /missing lock evidence for next/.test(x.reason)),
  );
});
test("a very long text in a function does not overflow the stack", () => {
  const words = Array.from({ length: 200_000 }, (_, i) => "w" + i).join(" ");
  const files = {
    "package.json": '{"name":"x"}',
    "seed.ts":
      "export async function up(db) { await db.query(`" + words + "`); }\n",
  };
  const report = analyze(files, [], {});
  assert.deepEqual(report.unknown, []);
  assert.equal(report.methods.length, 1);
});
test("the default budget grows with the source", () => {
  const files = { "package.json": '{"name":"x"}' };
  const body = "f(a.b,c.d);".repeat(31000);
  for (let i = 0; i < 10; i++)
    files[`f${i}.ts`] = `export function g${i}(){${body}}`;
  assert.throws(() => analyze(files, [], { budget: 5_000_000 }), /budget/);
  assert.deepEqual(analyze(files, [], {}).findings, []);
});
test("one metered syntax pass retains generated registrations, empty files and nested implementations", () => {
  const nested = (name) =>
    `function ${name}(tenant){return db.read({where:{tenant},limit:20,offset:0})}`;
  const source = (providers, key) => {
    const { "main.ts": main, ...other } = app(providers, key);
    return {
      ...other,
      "next.config.ts": "export default {cacheComponents:true}",
      "app/page.tsx": `function read(){'use cache';return fetch('/',{cache:'no-store'})}
        export default async function Page(){return read()}`,
      "empty.ts": "",
      "main.generated.ts": main + "\nfunction generated() {}",
      "helpers.ts": `function outer() {
        this.run();
        const data = [${"0,".repeat(4000)}];
        ${nested("inner")}
      }`,
    };
  };
  const limit = { budget: 6500 };
  const baseline = run(source(), limit);
  assert.deepEqual(
    baseline.findings.map((f) => f.rule),
    ["NEXT-CACHE-001"],
  );
  assert.ok(
    baseline.map.some((m) => m.key === "cache" && m.status === "no-store"),
  );
  const broken = source("Users");
  const result = run(broken, limit);
  assert.deepEqual(result, run(broken));
  assert.deepEqual(
    compare(baseline, result).added.map((f) => f.rule),
    ["NEST-DI-006"],
  );
  assert.ok(
    run(source("Users", "runtime()"), limit).unknown.some(
      (g) => g.pack === "nestjs",
    ),
  );
  assert.throws(() => run(broken, { budget: 3000 }), /budget/);
  const scope = result.scans.find((s) => s.domain === "scope sources");
  assert.ok(scope.complete && scope.inputs.includes("empty.ts"));
  const items = result.map.filter((m) => m.kind === "implementation");
  assert.ok(!items.some((m) => m.key === "generated"));
  assert.equal(items.find((m) => m.key === "outer").detail, undefined);
  assert.ok(items.find((m) => m.key === "inner").detail);
  const copy = run({ ...broken, "copy.ts": nested("another") }, limit);
  assert.equal(compare(result, copy).reuse[0].existing.key, "inner");
});
test("local JSON and declarations can participate in a graph without seeding source scans", () => {
  const report = run({
    "app/page.tsx": `import {name} from '../package.json'
      import {thing} from '../data.d.ts'
      export default function Page(){return name + thing}`,
    "data.d.ts": "export declare const thing:string",
  });
  for (const domain of ["scope sources", "selector sources"]) {
    const scan = report.scans.find((s) => s.domain === domain);
    assert.deepEqual(scan.inputs, ["app/page.tsx"]);
  }
  assert.deepEqual(report.findings, []);
});
test("duplicate implementations are advisory and retain query arguments", () => {
  const fn = (name, value, tenant = "tenant") =>
    "export function " +
    name +
    "(tenant:string){return db.user.findMany({where:{active:" +
    value +
    ",tenant:" +
    tenant +
    "},take:10})}";
  const a = { "a.ts": fn("active", true) };
  const b = { ...a, "b.ts": fn("list", true) };
  const result = delta(a, b);
  assert.equal(result.reuse.length, 1);
  assert.equal(result.added.length, 0);
  assert.equal(delta(a, { ...a, "b.ts": fn("list", false) }).reuse.length, 0);
  assert.equal(
    delta(a, { ...a, "b.ts": fn("list", true, "other") }).reuse.length,
    0,
  );
});
test("import visibility, global registration, re-export and aliases", () => {
  const src = app("Users");
  function check(
    exported,
    global = "",
    path = "Bridge",
    regs = "{provide:k(),useExisting:'base'}, {provide:'base',useValue:1}",
  ) {
    const code = src["main.ts"].replace(
      "@Module({providers:",
      `
 import {Global} from '@nestjs/common'
 ${global} @Module({providers:[${regs}],exports:[${exported}]}) class Lib{}
 @Module({imports:[Lib],exports:[Lib]}) class Bridge{}
 @Module({imports:[${path}],providers:`,
    );
    return run({
      "main.ts": code,
      "tokens.ts": src["tokens.ts"],
      "index.ts": src["index.ts"],
    });
  }
  const resolved = check("k()");
  assert.equal(resolved.findings.length, 0);
  assert.ok(
    resolved.map.some((x) =>
      x.detail?.includes("string:USERS_SERVICE -> string:base"),
    ),
  );
  assert.equal(check("").findings.length, 1);
  assert.equal(check("k()", "@Global()", "Lib").findings.length, 0);
  assert.ok(check("k()", "", "configure()").unknown.length);
  assert.ok(
    check("k()", "", "Bridge", "{provide:k(),useExisting:k()}").unknown.length,
  );
});
test("independent data can rename entry, decorators, selectors and metadata", () => {
  const p = parsePack({
    ...packs.find((p) => p.name === "nextjs"),
    // The synthetic dependency has no Next.js release reviews.
    verifiedReleases: undefined,
    name: "other",
    dependency: "example",
    version: "1.0.0",
    ownership: {
      roots: ["pages"],
      primary: "endpoint",
      exclusive: "view",
      configs: [],
      field: "suffixes",
      extensions: ["ts"],
      ignorePrefix: "_",
      rule: {
        id: "OTHER",
        source: "https://example.org/evidence",
        fix: "Move endpoint.",
      },
    },
  });
  const src = {
    "package.json": '{"dependencies":{"example":"1"}}',
    "package-lock.json":
      '{"packages":{"node_modules/example":{"version":"1.0.0"}}}',
    "pages/endpoint.ts": "",
    "pages/view.ts": "",
  };
  assert.equal(analyze(src, [p], {}).findings[0].rule, "OTHER");
});
test("unknown previous activation and newly exposed config are distinguished", () => {
  const b = { "app/page.tsx": "", "app/route.ts": "" };
  assert.equal(
    delta({ ...b, "next.config.ts": "export default runtime()" }, b).uncertain
      .length,
    1,
  );
  assert.equal(
    delta(
      { ...b, "next.config.ts": "export default {pageExtensions:['js']}" },
      b,
    ).added.length,
    1,
  );
});
test("nested last-write options are observations", () => {
  const report = run({
    "x.js":
      "const build=()=>({next:{revalidate:30}}); fetch('/',{...build(),cache:'no-store',next:{revalidate:5}})",
  });
  assert.ok(
    report.map.some((x) => x.key === "next.revalidate" && x.status === "5"),
  );
  assert.equal(report.findings.length, 0);
});
test("track the helper declaration and report an erased implicit type", () => {
  const src = app();
  const lookup = run(src).map.find((x) => x.kind === "lookup");
  assert.ok(lookup.related.some((site) => site.file === "tokens.ts"));
  src["main.ts"] = src["main.ts"].replace("@I(k())", "");
  assert.ok(run(src).unknown.length);
  src["tsconfig.json"] =
    '{"compilerOptions":{"experimentalDecorators":true,"emitDecoratorMetadata":true}}';
  assert.equal(run(src).findings[0].rule, "NEST-DI-009");
});
test("the same immutable conditional key matches both ends without guessing a branch", () => {
  const src = app("Users,{provide:TOKEN,useValue:1}", "TOKEN");
  src["main.ts"] = "const TOKEN=flag?'A':'B';\n" + src["main.ts"];
  assert.ok(
    run(src).map.some((x) => x.kind === "lookup" && x.status === "resolved"),
  );
  const noProvider = {
    ...src,
    "main.ts": src["main.ts"].replace(",{provide:TOKEN,useValue:1}", ""),
  };
  assert.equal(run(noProvider).findings.length, 0);
  assert.ok(run(noProvider).unknown.length);
});
test("unresolved inputs count towards coverage", () => {
  const r = run(app("Users", "runtime()"));
  assert.equal(r.coverage.find((x) => x.rule === "NEST-DI-006").count, 1);
});
test("stale manifest and lock requests cannot activate release checks", () => {
  const report = run({
    "package.json": '{"dependencies":{"next":"^17"}}',
    "package-lock.json":
      '{"packages":{"":{"dependencies":{"next":"^16"}},"node_modules/next":{"version":"16.5.2"}}}',
    "app/page.tsx": "",
    "app/route.ts": "",
  });
  assert.equal(report.findings.length, 0);
  assert.equal(report.bindings.length, 0);
  assert.ok(report.unknown.length);
});
test("monorepo release lookup chooses nearest workspace lock entry", () => {
  const report = run({
    "package-lock.json":
      '{"packages":{"apps/b":{"dependencies":{"next":"^15"}},"node_modules/next":{"version":"16.5.2"},"apps/b/node_modules/next":{"version":"15.0.0"}}}',
    "apps/b/package.json": '{"dependencies":{"next":"^15"}}',
    "apps/b/app/page.tsx": "",
    "apps/b/app/route.ts": "",
  });
  assert.equal(report.bindings[0].version, "15.0.0");
  assert.equal(report.findings[0].advisory, true);
});
for (const [decorator, id] of [
  ["Controller", "NEST-MOD-002"],
  ["Catch", "NEST-MOD-003"],
]) {
  test("reject misplaced " + decorator + " with pinned evidence", () => {
    const src = app();
    src["main.ts"] = src["main.ts"]
      .replace("Injectable,", decorator + ",")
      .replace("@Injectable()", "@" + decorator + "()")
      .replace("providers:[", "imports:[Users],providers:[");
    const result = run(src);
    assert.equal(result.findings.length, 1);
    assert.equal(result.findings[0].rule, id);
    assert.match(result.findings[0].source, /v12\.7\.2/);
  });
}
test("import aliases and route decorators produce map entries", () => {
  const src = app();
  src["main.ts"] +=
    "\nimport {Controller as C,Get as G} from '@nestjs/common'; @C('users') class Http { @G('active') list(){} }";
  assert.ok(
    run(src).map.some(
      (x) => x.kind === "route" && x.key === "Get /users/active",
    ),
  );
});
test("pack and source order do not affect findings", () => {
  const src = {
    ...base,
    ...app("Users"),
    "app/route.ts": "",
    "app/page.tsx": "",
  };
  const first = analyze(src, packs);
  const second = analyze(
    Object.fromEntries(Object.entries(src).reverse()),
    [...packs].reverse(),
  );
  assert.deepEqual(first, second);
  assert.equal(first.findings.length, 2);
});
test("duplicate suggestions preserve projection, order, pagination and transaction", () => {
  const code =
    "export function read(id:string){return db.find({select:['name'],order:'asc',take:10,transaction:tx,where:{id:id}})}";
  const a = { "one.ts": code };
  for (const [from, to] of [
    ["name", "email"],
    ["asc", "desc"],
    ["10", "20"],
    ["tx", "other"],
  ]) {
    const b = {
      ...a,
      "two.ts": code.replace("read", "load").replace(from, to),
    };
    assert.deepEqual(delta(a, b).reuse, []);
  }
});
test("advisory method reuse stays inside the class and retains receiver and tenant", () => {
  const method =
    "read(tenant:string){return this.db.find({where:{tenant:tenant},take:10})}";
  const next = method
    .replace("read", "load")
    .replaceAll("tenant:string", "org:string")
    .replace("tenant:tenant", "tenant:org");
  const src = (x) => ({ "a.ts": "export class Repo{" + method + x + "}" });
  const result = delta(src(""), src(next));
  assert.equal(result.reuse.length, 1);
  assert.equal(result.reuse[0].existing.key, "Repo.read");
  assert.deepEqual(result.added, []);
  for (const x of [
    next.replace("this.db", "this.tx"),
    next.replace("tenant:org", "tenant:other"),
    "static " + next,
    "}class Other{" + next,
  ])
    assert.deepEqual(delta(src(""), src(x)).reuse, []);
});
test("matching receiver spellings from different external imports are distinct", () => {
  const src = (from) =>
    "import {db} from '" +
    from +
    "';export function list(id:string){return db.query({key:id,limit:2})}";
  const a = { "a.ts": src("one") };
  assert.equal(delta(a, { ...a, "b.ts": src("two") }).reuse.length, 0);
  assert.equal(delta(a, { ...a, "b.ts": src("one") }).reuse.length, 1);
});
test("reuse follows local import aliases without confusing a second connection or shared calls", () => {
  const fn = (name, alias) =>
    `export function ${name}(tenant:string){return ${alias}.query({where:{tenant:tenant},order:'asc',take:10})}`;
  const before = {
    "db.ts": "export const db=connect();" + fn("existing", "db"),
    "index.ts": "export {db as store} from './db'",
    "second.ts": "export const store=connect()",
  };
  const after = {
    ...before,
    "db.ts": "// moved\n" + before["db.ts"],
    "reader.ts": "import {store as conn}from './index';" + fn("read", "conn"),
  };
  const result = delta(before, after);
  assert.equal(result.reuse.length, 1);
  assert.equal(result.reuse[0].existing.key, "existing");
  assert.deepEqual(
    delta(before, {
      ...after,
      "reader.ts": after["reader.ts"].replace("./index", "./second"),
    }).reuse,
    [],
  );
  assert.deepEqual(
    delta(before, {
      ...before,
      "reader.ts":
        "import {existing} from './db';export function read(id:string){return existing(id)}",
    }).reuse,
    [],
  );
});
test("Imports that the TypeScript checker cannot handle do not stop the analysis", () => {
  const page = {
    "app/page.tsx":
      "'use client';export const metadata={};export default function P(){return null}",
  };
  for (const extra of [
    { "a.ts": "const a = await import.defer('./b.js'); a.run();" },
    {
      "tsconfig.json": JSON.stringify({
        compilerOptions: { paths: { d: ["./c/x.d.ts", "./c/x.tsx"] } },
      }),
      "c/x.tsx": "export default function A(){return <p/>}",
      "p/x.tsx": "import N from 'd'; export const B = () => <N/>;",
    },
    {
      "s.js": "export const named = 1; export default 'x';",
      "m.js": "module.exports = require('./s');",
      "a.js": "import * as ns from './m'; ns.default.trim();",
    },
  ]) {
    const rules = (r) => r.findings.map((f) => [f.rule, f.file]);
    const expected = rules(run(page));
    assert.ok(expected.length);
    assert.deepEqual(rules(run({ ...page, ...extra })), expected);
  }
});
test("a failure of the TypeScript compiler costs one package its check, not all", () => {
  const { Language } = require("../.build/language");
  const files = {
    ...base,
    "app/items/page.tsx": "",
    "app/items/route.ts": "",
    "sub/package.json": base["package.json"],
    "sub/package-lock.json": base["package-lock.json"],
    "sub/a.ts": "import { redirect } from 'next/navigation'; redirect('/');",
  };
  const { declaration } = Language.prototype;
  Language.prototype.declaration = function (n) {
    if (n.getSourceFile().fileName.endsWith("sub/a.ts"))
      throw Error("Debug Failure.");
    return declaration.call(this, n);
  };
  try {
    const report = analyze(files, packs, { partial: true });
    assert.deepEqual(
      report.unknown
        .filter((x) => x.stopped)
        .map((x) => [x.consumer, x.reason]),
      [["sub", "Package not checked: the TypeScript compiler failed"]],
    );
    assert.deepEqual(
      report.findings.map((f) => f.rule),
      ["NEXT-APP-001"],
    );
    assert.throws(() => analyze(files, packs, {}), /Debug Failure/);
  } finally {
    Language.prototype.declaration = declaration;
  }
});
