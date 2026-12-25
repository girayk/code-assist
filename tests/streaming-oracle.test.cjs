const assert = require("node:assert/strict");
const { test } = require("node:test");
const { analyze } = require("../.build/engine");
const { loadPacks } = require("../.build/pack");

const pack = loadPacks("packs").find((entry) => entry.name === "nextjs");
const manifest = {
  "package.json": JSON.stringify({ dependencies: { next: pack.version } }),
  "package-lock.json": JSON.stringify({
    packages: { "node_modules/next": { version: pack.version } },
  }),
};

test("streaming depth follows invoked JSX callbacks and stops at deferred ones", () => {
  const report = analyze(
    {
      ...manifest,
      "app/page.tsx": `import {Suspense as S} from 'react'
        export default function Page(){return <S>
          {(() => <S><Child/></S>)()}
          {() => <S><Deferred/></S>}
          {(() => { const discarded=<S/>; return null })()}
          {(function*(){yield <S/>})()}
        </S>}`,
    },
    [pack],
  );
  const rows = report.map.filter(
    (entry) => entry.kind === "feature" && entry.key === "streaming",
  );
  assert.deepEqual(
    rows.map((entry) => entry.facts.depth).sort(),
    [0, 0, 0, 0, 1],
  );
  assert.equal(
    rows.filter((entry) => entry.facts.depth === 1)[0].facts.childElements,
    1,
  );
});
