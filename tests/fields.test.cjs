const { test } = require("node:test");
const assert = require("node:assert/strict");
const { loadPacks } = require("../.build/pack");
const { analyze, compare } = require("../.build/engine");
const packs = loadPacks("packs");
const base = {
  "package.json":
    '{"dependencies":{"next":"16.5.2","@nestjs/graphql":"14.2.2"}}',
  "package-lock.json":
    '{"packages":{"node_modules/next":{"version":"16.5.2"},"node_modules/@nestjs/graphql":{"version":"14.2.2"}}}',
};
const run = (files) => analyze({ ...base, ...files }, packs);
const graphql = (body) =>
  run({
    "schema.ts":
      "import {createUnionType as union, registerEnumType as register} from '@nestjs/graphql';" +
      body,
  });
const image = (props) =>
  run({
    "component.tsx":
      "import Thumb from 'next/image';const x=<Thumb " + props + " />",
  });
test("a factory sees its input before its own possible writes", () => {
  const font = (before) =>
    run({
      "font.ts":
        "import font from 'next/font/local'; import change from 'external'; const opts={};" +
        before +
        "const result=font(opts)",
    });
  assert.deepEqual(
    font("").findings.map((f) => f.rule),
    ["NEXT-FONT-001"],
  );
  for (const prior of [
    "const alias=opts;change(alias);",
    "change(opts);",
    "opts.src=runtime();",
  ]) {
    const report = font(prior);
    assert.deepEqual(report.findings, []);
    assert.ok(report.unknown.length);
  }
});

test("independent selector checks evaluate every field without letting an earlier unknown or violation hide a sibling", () => {
  for (const [args, first, next] of [
    ["{types:null}", "violation", "violation"],
    ["{name:dynamic(),types:null}", "unknown", "violation"],
  ]) {
    const results = graphql("union(" + args + ")").evaluations;
    assert.equal(results.find((r) => r.rule === "NEST-GQL-002").outcome, first);
    assert.equal(results.find((r) => r.rule === "NEST-GQL-003").outcome, next);
  }
});
test("factory argument positions distinguish absent names and member factories", () => {
  for (const [code, id] of [
    ["register(Enum)", "001"],
    ["register(Enum,{name:3})", "001"],
    ["union({name:'',types:()=>[A]})", "002"],
    ["union({name:'One',types:[]})", "003"],
  ]) {
    assert.deepEqual(
      graphql(code).findings.map((f) => f.rule),
      ["NEST-GQL-" + id],
    );
  }
  const good = graphql(
    "const label=()=> 'One';register(Enum,{name:' '}); union({name:label(),types:()=>[A,B]})",
  );
  assert.deepEqual(good.findings, []);
  assert.deepEqual(good.unknown, []);
  for (const code of [
    "function init(){ return union({name:'',types:()=>[A]}) }",
    "const make = () => union({name:'',types:()=>[A]})",
    "export default union({name:'',types:()=>[A]})",
    "const s = await union({name:'',types:()=>[A]})",
  ]) {
    assert.deepEqual(
      graphql(code).findings.map((f) => f.rule),
      ["NEST-GQL-002"],
      code,
    );
  }
  for (const code of [
    "union({...defaults})",
    "union({name:'One',types:wrapper()})",
    "function f(opts:any){ union(opts) }",
    "if (condition) union({})",
  ]) {
    const result = graphql(code);
    assert.ok(result.unknown.length);
    assert.deepEqual(result.findings, []);
  }
});
test("JSX checks apply last writes and preserve static imports and fill", () => {
  const src = "src='https://assets.example/a.png'";
  const invalid = image(src + " width={20}");
  assert.deepEqual(
    invalid.findings.map((f) => f.rule),
    ["NEXT-IMAGE-001"],
  );
  for (const props of [
    src + " fill",
    src + " {...{width:20,height:10}}",
    "src='/local'",
    "src={staticImage}",
  ])
    assert.deepEqual(image(props).findings, []);
  const unknown = image(src + " {...runtime()}");
  assert.ok(unknown.unknown.length);
  assert.deepEqual(unknown.findings, []);
  assert.equal(compare(unknown, invalid).uncertain.length, 1);
});
test("unknown JSX props cannot mask a proven ownership conflict", () => {
  const a = {
    "app/x/page.tsx":
      "import Img from 'next/image'; export default function Page(){return <Img {...runtime()}/>}",
  };
  const d = compare(run(a), run({ ...a, "app/x/route.ts": "" }));
  assert.deepEqual(
    d.added.map((x) => x.rule),
    ["NEXT-APP-001"],
  );
});
test("unresolved JSX props do not hide a new violation in a sibling component", () => {
  const page = (props) =>
    run({
      "component.tsx": `import To from 'next/link'
 function A(){return <To {...runtime()} />}
 function B(){return <To ${props} />}`,
    });
  const diff = compare(page("href='/a' replace"), page("replace"));
  assert.equal(diff.added.length, 1);
  assert.equal(diff.uncertain.length, 0);
});

test("JSX flags distinguish explicit false from shorthand and obey the last spread", () => {
  const outcome = (attrs) =>
    image(attrs).evaluations.find((x) => x.rule === "NEXT-IMAGE-001").outcome;
  const src = "src='https://images.example/a.png'";
  assert.equal(outcome(src + " fill={false}"), "violation");
  assert.equal(outcome(src + " fill {...options}"), "unknown");
  assert.equal(outcome("{...options} fill"), "inapplicable");
  assert.equal(outcome("src={runtime()} fill={true}"), "inapplicable");
  assert.equal(outcome(src + " {...{fill:true}} fill={false}"), "violation");
  assert.equal(outcome(src + " width={4} height={3}"), "pass");
});

test("enum pipe construction only rejects a provably falsy argument at an eager site", () => {
  const nest = packs.find((p) => p.name === "nestjs");
  const dependencies = { [nest.dependency]: nest.version, ...nest.requires };
  const inspect = (body, from = "@nestjs/common") =>
    analyze(
      {
        "package.json": JSON.stringify({ dependencies }),
        "package-lock.json": JSON.stringify({
          packages: Object.fromEntries(
            Object.entries(dependencies).map(([k, version]) => [
              "node_modules/" + k,
              { version },
            ]),
          ),
        }),
        "controller.ts":
          "import {ParseEnumPipe as Pipe,Param} from '" + from + "';" + body,
      },
      [nest],
    )
      .evaluations.filter((e) => e.rule === "NEST-PIPE-003")
      .map((e) => e.outcome);
  for (const expr of [
    "new Pipe",
    "new Pipe()",
    "new Pipe(undefined)",
    "new Pipe(null,{optional:true})",
    "new Pipe(0)",
    "new Pipe('')",
    "new Pipe(false)",
  ])
    assert.deepEqual(inspect("const pipe=" + expr), ["violation"], expr);
  assert.deepEqual(
    inspect("class C{read(@Param('id',new Pipe(null)) id:string){}}"),
    ["violation"],
  );
  assert.deepEqual(inspect("const keys={read:'r'}; new Pipe(keys)"), ["pass"]);
  for (const body of [
    "function unused(){new Pipe()}",
    "const make = () => new Pipe()",
    "export default new Pipe()",
  ])
    assert.deepEqual(inspect(body), ["violation"], body);
  for (const body of [
    "new Pipe(runtime)",
    "new Pipe(({}).constructor)",
    "const field=({}).toString; new Pipe(field)",
    "declare enum Keys{A};new Pipe(Keys)",
    "new Pipe(Keys);enum Keys{A}",
    "new Pipe(...args)",
    "function f(x:any){new Pipe(x)}",
    "const x=false && new Pipe()",
    "function unused(){class C{read(@Param(new Pipe()) x:string){}}}",
  ])
    assert.deepEqual(inspect(body), ["unknown"], body);
  assert.deepEqual(inspect("enum Keys{A};new Pipe(Keys)"), ["pass"]);
  assert.deepEqual(inspect("new Pipe()", "lookalike"), []);
});

test("either effective fill setting exempts dimensions for a remote image", () => {
  const outcome = (props) =>
    image("src='https://host/image' " + props).evaluations.find(
      (x) => x.rule === "NEXT-IMAGE-001",
    ).outcome;
  assert.equal(outcome('layout="fill" fill={false}'), "inapplicable");
  assert.equal(outcome('layout="fixed" fill'), "inapplicable");
  assert.equal(
    outcome('layout="fill" {...{layout:"responsive"}}'),
    "violation",
  );
  assert.equal(outcome('{...runtime()} layout="fill"'), "inapplicable");
  assert.equal(outcome('layout="fill" {...runtime()}'), "unknown");
  assert.equal(outcome("layout={runtime()}"), "unknown");
});
