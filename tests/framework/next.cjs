const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { page, layout, build } = require("./next-fixture.cjs");
const slot = { "app/@info/page.js": page };
const nested = { ...slot, "app/settings/page.js": page };
const missing =
  /Missing required default\.js file for parallel route at app\/@info/;
const unmatched =
  /settings is missing a matching page or default\.tsx in @info/;
const custom = {
  "next.config.mjs": "export default {webpack(config){return config}}",
};
build(
  "named slot with an unmatched child",
  nested,
  "NEXT-SLOT-001",
  /missing a matching page or default|Missing required default\.js file/,
);
build("named slot with matching fallback", {
  ...nested,
  "app/@info/default.js": page,
});
build("leaf slot under a child segment", {
  "app/panel/layout.js": layout
    .replace("<html><body>", "<>")
    .replace("</body></html>", "</>"),
  "app/panel/page.js": page,
  "app/panel/@info/page.js": page,
});
build("root leaf Webpack has stricter behavior", slot, undefined, missing);
build("root leaf Turbopack", slot, undefined, undefined, []);
const covered = { ...nested, "app/@info/settings/page.js": page };
build("matched root sibling Webpack", covered, undefined, missing);
build("matched root sibling Turbopack", covered, undefined, undefined, []);
build("unmatched child Turbopack", nested, "NEXT-SLOT-001", unmatched, []);
const panel = {
  "app/panel/layout.js":
    "export default function Panel({children,info}){return <>{children}{info}</>}",
  "app/panel/page.js": page,
  "app/panel/@info/page.js": page,
  "app/panel/settings/page.js": page,
};
build("nested unmatched child Webpack", panel, "NEXT-SLOT-001", unmatched);
build("nested matched child Webpack", {
  ...panel,
  "app/panel/@info/settings/page.js": page,
});
build(
  "nested unmatched child Turbopack",
  panel,
  "NEXT-SLOT-001",
  unmatched,
  [],
);
build(
  "nested matched child Turbopack",
  { ...panel, "app/panel/@info/settings/page.js": page },
  undefined,
  undefined,
  [],
);
build(
  "grouped child next to a nested slot",
  { ...panel, "app/panel/@info/(g)/settings/page.js": page },
  undefined,
  undefined,
  [],
);
build(
  "custom webpack with explicit Turbopack settings",
  { "next.config.mjs": "export default {webpack(c){return c},turbopack:{}}" },
  undefined,
  undefined,
  [],
);
build("explicit bundler overrides config", custom, undefined, undefined, [
  "--turbopack",
]);
build(
  "grouped URL collision",
  { "app/(shop)/items/page.js": page, "app/(marketing)/items/page.js": page },
  "NEXT-GROUP-001",
  /same path|conflicting.*pages/i,
);
const groupedDownload = { "app/(shop)/guide.html/page.js": page };
build(
  "grouped dotted URL collision",
  { ...groupedDownload, "app/(marketing)/guide.html/page.js": page },
  "NEXT-GROUP-001",
  /same path|conflicting.*pages/i,
  [],
);
build(
  "page in a group below a page of the same path",
  { "app/x/page.js": page, "app/x/(g)/page.js": page },
);
build(
  "different parameter names for one path",
  { "app/(a)/[id]/page.js": page, "app/(b)/[slug]/page.js": page },
  "NEXT-GROUP-001",
  /Ambiguous app routes/,
  [],
);
build(
  "distinct dotted URLs in separate groups",
  { ...groupedDownload, "app/(marketing)/guide.pdf/page.js": page },
  undefined,
  undefined,
  [],
);
build(
  "custom Webpack with exact default command",
  custom,
  "NEXT-BUILD-001",
  /using Turbopack, with a .webpack. config and no .turbopack. config/i,
  [],
);
build("custom Webpack explicitly selected", custom);

const { "app/panel/settings/page.js": settings, ...base } = panel;
const grouped = { ...base, "app/panel/(shop)/settings/page.js": settings };
build("grouped sibling Webpack", grouped, "NEXT-SLOT-001", unmatched);
build("grouped sibling Turbopack", grouped, "NEXT-SLOT-001", unmatched, []);
build(
  "deep sibling",
  { ...base, "app/panel/settings/user/page.js": settings },
  "NEXT-SLOT-001",
  /settings\/user is missing a matching page/,
  [],
);
build(
  "sibling from another slot",
  { ...base, "app/panel/@other/settings/page.js": settings },
  "NEXT-SLOT-001",
  unmatched,
  [],
);
const { "app/panel/layout.js": panelLayout, ...withoutLayout } = panel;
build("no declaring layout", withoutLayout, undefined, undefined, []);
build(
  "deep siblings covered",
  {
    ...base,
    "app/panel/settings/user/page.js": settings,
    "app/panel/@info/settings/user/page.js": settings,
  },
  undefined,
  undefined,
  [],
);
build(
  "grouped siblings with fallback",
  { ...grouped, "app/panel/@info/default.js": page },
  undefined,
  undefined,
  [],
);
build(
  "async export with default build command",
  { "next.config.mjs": "export default async()=>({webpack(c){return c}})" },
  undefined,
  undefined,
  [],
);
build(
  "synchronous factory with default build command",
  { "next.config.mjs": "export default ()=>({webpack(c){return c}})" },
  "NEXT-BUILD-001",
  /using Turbopack, with a .webpack. config and no .turbopack. config/i,
  [],
);
build("async export with explicit bundler", {
  "next.config.mjs": "export default async()=>({webpack(c){return c}})",
});
build(
  "CommonJS export gains explicit Turbopack settings through an alias",
  {
    "next.config.js":
      "module.exports={webpack(c){return c}};const alias=module.exports;alias.turbopack={}",
  },
  undefined,
  undefined,
  [],
);

const overlappingRoutes = {
  "app/items/page.jsx": page,
  "app/items/route.js": "export function GET(){return new Response('ok')}",
};
for (const [extensions, rule, message] of [
  ["['js']"],
  ["['js','jsx']", "NEXT-APP-001", /conflict|cannot have two parallel pages/i],
])
  build(
    `imported configuration helper returns page extensions ${extensions}`,
    {
      ...overlappingRoutes,
      "next.config.mjs":
        "import { settings } from './settings.mjs'; export default (phase, context) => settings()",
      "settings.mjs":
        "export function settings(){return {pageExtensions:" +
        extensions +
        "}}",
    },
    rule,
    message,
    [],
  );
const jsOnly = "module.exports={};module.exports.pageExtensions=['js']";
build(
  "CommonJS field write excludes a JSX page",
  {
    ...overlappingRoutes,
    "next.config.js": jsOnly,
  },
  undefined,
  undefined,
  [],
);
build(
  "last computed CommonJS field write restores the route conflict",
  {
    ...overlappingRoutes,
    "next.config.js":
      jsOnly + ";module['exports']['pageExtensions']=['js','jsx']",
  },
  "NEXT-APP-001",
  /conflict|cannot have two parallel pages/i,
  [],
);

for (const [field, value, rule, error] of [
  [
    "pageExtensions",
    "[]",
    "NEXT-CONFIG-001",
    /pageExtensions is an empty array/,
  ],
  [
    "pageExtensions",
    "['js',42]",
    "NEXT-CONFIG-001",
    /pageExtensions is not an array of strings/,
  ],
  ["distDir", "'   '", "NEXT-CONFIG-002", /distDir can not be an empty string/],
  ["basePath", "'/shop/'", "NEXT-CONFIG-003", /basePath should not end with/],
  ["target", "'serverless'", "NEXT-TARGET-001", /target.*no longer supported/],
])
  build(
    "configuration contract rejects " + field + " " + value,
    {
      "next.config.js": "module.exports={" + field + ":" + value + "}",
    },
    rule,
    error,
    [],
  );
build(
  "configuration contract accepts supported output and path settings",
  {
    "next.config.js":
      "module.exports={target:'server',pageExtensions:['js'],basePath:'/shop',distDir:'.next'}",
  },
  undefined,
  undefined,
  [],
);
build(
  "configuration contract keeps default extensions for null",
  {
    ...overlappingRoutes,
    "next.config.js": "module.exports={pageExtensions:null}",
  },
  "NEXT-APP-001",
  /conflict|cannot have two parallel pages/i,
  [],
);
build(
  "configuration contract does not interpret unsupported CommonJS filename",
  {
    "next.config.cjs": "module.exports={basePath:'bad'}",
  },
  undefined,
  /via 'next.config.cjs' is not supported/i,
  [],
);

for (const flags of [[], ["--webpack"]]) {
  const bundler = flags.length ? "Webpack" : "Turbopack";
  build(
    bundler + " rejects overlapping workspace package lists",
    {
      "next.config.js":
        "module.exports={transpilePackages:['@local/shared'],serverExternalPackages:['@local/shared']}",
    },
    "NEXT-WORKSPACE-001",
    /transpilePackages.*conflict with.*serverExternalPackages/,
    flags,
  );
}

// Each production server has its own cached instrumentation registration.
function registration(fails) {
  return (dir) => {
    const check = spawnSync(
      process.execPath,
      [
        "-e",
        `
      const {ensureInstrumentationRegistered}=require('next/dist/server/lib/router-utils/instrumentation-globals.external');
      ensureInstrumentationRegistered(process.cwd(),'.next').then(()=>console.log('registration complete')).catch(err=>{console.error(err.message);process.exitCode=1})
    `,
      ],
      {
        cwd: dir,
        env: {
          PATH: process.env.PATH,
          NODE_ENV: "production",
          NEXT_RUNTIME: "nodejs",
          NEXT_TELEMETRY_DISABLED: "1",
        },
        encoding: "utf8",
        timeout: 10000,
      },
    );
    if (check.error) throw check.error;
    assert.equal(check.status, fails ? 1 : 0, check.stderr);
    if (fails)
      assert.match(
        check.stderr,
        /instrumentation hook: .*register is not a function/,
      );
    else
      assert.match(
        check.stdout,
        /registered fixture[\s\S]*registration complete/,
      );
  };
}
build(
  "production instrumentation rejects a truthy non-callable register export",
  {
    "instrumentation.js": "export const register=42",
  },
  "NEXT-INSTRUMENT-001",
  undefined,
  [],
  registration(true),
);
build(
  "production instrumentation runs alongside disjoint workspace package lists",
  {
    "next.config.js":
      "module.exports={transpilePackages:['@local/shared'],serverExternalPackages:['@local/other']}",
    "instrumentation.js":
      "export function register(){console.log('registered fixture')}",
    "src/instrumentation.js": "export const register=42",
    "app/page.js": `import {Suspense as S} from 'react'
  export default function Page(){return <S fallback={null}>{(()=> <S fallback={null}><main>content</main></S>)()}</S>}`,
  },
  undefined,
  undefined,
  [],
  registration(false),
);

build(
  "the loading entry must render as a component",
  { "app/loading.js": "export default 42" },
  "NEXT-LOADING-001",
  /default export is not a React Component in "\/(?:(?:404|500)\/)?loading"/,
  [],
);
build(
  "a component loading boundary can render beside a static page",
  { "app/loading.js": "export default function Loading(){return <p>wait</p>}" },
  undefined,
  undefined,
  [],
);

const wellKnown = { "app/(one)/.well-known/info/page.js": page };
build(
  "grouped leading-dot URL collision",
  {
    ...wellKnown,
    "app/(two)/.well-known/info/page.js": page,
  },
  "NEXT-GROUP-001",
  /same path|conflicting.*pages/i,
  [],
);
build(
  "distinct leading-dot URLs in separate groups",
  {
    ...wellKnown,
    "app/(two)/.well-known/other/page.js": page,
  },
  undefined,
  undefined,
  [],
);

for (const [config, conflict] of [
  [
    "exports.pageExtensions=['js'];exports['pageExtensions']=['js','jsx']",
    true,
  ],
  [
    "exports.pageExtensions=['js','jsx'];module.exports={pageExtensions:['js']};exports.pageExtensions=['jsx','js']",
    false,
  ],
])
  build(
    "CommonJS exports binding " + (conflict ? "active" : "detached"),
    { ...overlappingRoutes, "next.config.js": config },
    conflict ? "NEXT-APP-001" : undefined,
    conflict ? /conflict|cannot have two parallel pages/i : undefined,
    [],
  );
