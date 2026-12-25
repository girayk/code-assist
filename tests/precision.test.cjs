const { test } = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { loadPacks } = require("../.build/pack");
const { analyze, compare } = require("../.build/engine");

const packs = loadPacks("packs");

const nestBase = {
  "package.json": JSON.stringify({
    dependencies: { "@nestjs/core": "12.7.2", "@nestjs/common": "12.7.2" },
  }),
  "package-lock.json": JSON.stringify({
    packages: {
      "node_modules/@nestjs/core": { version: "12.7.2" },
      "node_modules/@nestjs/common": { version: "12.7.2" },
    },
  }),
  "tsconfig.json": JSON.stringify({
    compilerOptions: {
      experimentalDecorators: true,
      emitDecoratorMetadata: true,
    },
  }),
};

const nextBase = {
  "package.json": JSON.stringify({ dependencies: { next: "16.5.2" } }),
  "package-lock.json": JSON.stringify({
    packages: { "node_modules/next": { version: "16.5.2" } },
  }),
};

const outcomes = (report, rule) =>
  report.evaluations.filter((e) => e.rule === rule).map((e) => e.outcome);

test("external call wrapping a class in a shorthand property or helper parameter does not invalidate the class", () => {
  const report = analyze(
    {
      ...nestBase,
      "meta.ts": `
        import { SetMetadata } from '@nestjs/common';
        export const Tag = (target: unknown) => SetMetadata('tag', { target });
      `,
      "app.ts": `
        import { Injectable, Module } from '@nestjs/common';
        import { NestFactory } from '@nestjs/core';
        import { Tag } from './meta';
        @Injectable() export class Policy {}
        @Tag(Policy) export class Guard {}
        @Injectable() export class Service { constructor(public p: Policy) {} }
        @Module({ providers: [Policy, Service] }) class AppModule {}
        void NestFactory.create(AppModule);
      `,
    },
    packs,
  );
  assert.deepEqual(outcomes(report, "NEST-PRV-001"), []);
  assert.deepEqual(outcomes(report, "NEST-DI-006"), ["pass"]);
  assert.deepEqual(outcomes(report, "NEST-DI-009"), ["pass"]);

  // Direct mutation still invalidates the class declaration.
  const mutated = analyze(
    {
      ...nestBase,
      "app.ts": `
        import { Injectable, Module } from '@nestjs/common';
        import { NestFactory } from '@nestjs/core';
        @Injectable() export class Policy {}
        Object.assign(Policy, { extra: 1 });
        @Module({ providers: [Policy] }) class AppModule {}
        void NestFactory.create(AppModule);
      `,
    },
    packs,
  );
  assert.ok(mutated.unknown.some((g) => g.reason.includes("Unresolved registration token")));
});

test("opaque external import does not erase resolved DI lookups or self-dependency checks", () => {
  const report = analyze(
    {
      ...nestBase,
      "app.ts": `
        import { Injectable, Module } from '@nestjs/common';
        import { NestFactory } from '@nestjs/core';
        import { ExternalModule, ExternalService } from 'some-external-pkg';
        @Injectable() class Repo {}
        @Module({ providers: [Repo], exports: [Repo] }) class DataModule {}
        @Injectable() class OkService {
          constructor(private repo: Repo, private ext: ExternalService) {}
        }
        @Injectable() class SelfService {
          constructor(private self: SelfService) {}
        }
        @Injectable() class MissingDep {}
        @Injectable() class MissingReader {
          constructor(private missing: MissingDep) {}
        }
        @Module({
          imports: [ExternalModule.forRoot(), DataModule],
          providers: [OkService, SelfService, MissingReader],
        })
        class AppModule {}
        void NestFactory.create(AppModule);
      `,
    },
    packs,
  );
  const byLine = (rule) =>
    Object.fromEntries(
      report.evaluations
        .filter((e) => e.rule === rule)
        .map((e) => [e.line, e.outcome]),
    );
  // Repo is resolved -> pass for both; ExternalService -> pass for self, unknown for missing.
  const di6 = report.evaluations.filter((e) => e.rule === "NEST-DI-006");
  const di9 = report.evaluations.filter((e) => e.rule === "NEST-DI-009");
  assert.equal(di6.filter((e) => e.outcome === "pass").length, 2); // Repo + SelfService (own)
  assert.equal(di6.filter((e) => e.outcome === "unknown").length, 2); // ExternalService + MissingDep
  assert.equal(di6.filter((e) => e.outcome === "violation").length, 0); // ExternalModule might be global
  assert.equal(di9.filter((e) => e.outcome === "violation").length, 1); // SelfService
  assert.equal(di9.filter((e) => e.outcome === "pass").length, 3); // Repo, ExternalService, MissingDep
  assert.ok(byLine("NEST-DI-009"));
});

test("conditional callable implementation satisfies binding and visibility without poisoning sibling providers", () => {
  const make = (expr) =>
    analyze(
      {
        ...nestBase,
        "app.ts": `
          import { Inject, Injectable, Module } from '@nestjs/common';
          import { NestFactory } from '@nestjs/core';
          declare const flag: boolean;
          const TOKEN = Symbol('TOKEN');
          @Injectable() class A {}
          @Injectable() class B {}
          @Injectable() class Sibling {}
          @Injectable() class Reader {
            constructor(@Inject(TOKEN) private t: unknown, private s: Sibling) {}
          }
          @Module({
            providers: [Sibling, { provide: TOKEN, useClass: ${expr} }, Reader],
          })
          class AppModule {}
          void NestFactory.create(AppModule);
        `,
      },
      packs,
    );
  const ok = make("flag ? A : B");
  assert.deepEqual(outcomes(ok, "NEST-PRV-001"), ["pass"]);
  assert.deepEqual(outcomes(ok, "NEST-DI-006"), ["pass", "pass"]);
  assert.deepEqual(outcomes(ok, "NEST-DI-009"), ["pass", "pass"]);

  for (const bad of ["flag ? A : null", "unknownVar"]) {
    const res = make(bad);
    assert.ok(outcomes(res, "NEST-PRV-001").includes("unknown"), bad);
    assert.ok(outcomes(res, "NEST-DI-006").includes("unknown"), bad);
  }
});

test("JSX presence predicate accepts syntactically guaranteed non-nullish expressions and keeps dynamic ones unknown", () => {
  const link = (expr) =>
    analyze(
      {
        ...nextBase,
        "c.tsx": `
          import Link from 'next/link';
          declare const id: string;
          declare const flag: boolean;
          declare const maybe: string | undefined;
          declare const props: Record<string, unknown>;
          declare function compute(): string;
          export const el = <Link ${expr} className={compute()} />;
        `,
      },
      packs,
    );

  for (const valid of [
    'href="/home"',
    "href={`/users/${id}`}",
    'href={"/users/" + id}',
    'href={flag ? "/a" : "/b"}',
    'href={maybe ?? "/"}',
    'href={maybe || "/"}',
    'href={{ pathname: "/users", query: { id } }}',
  ]) {
    assert.deepEqual(outcomes(link(valid), "NEXT-LINK-001"), ["pass"], valid);
  }

  for (const uncertain of [
    "href={maybe}",
    'href={flag ? "/a" : maybe}',
    'href={flag && "/a"}',
    'href="/a" {...props}',
  ]) {
    assert.deepEqual(outcomes(link(uncertain), "NEXT-LINK-001"), ["unknown"], uncertain);
  }

  for (const invalid of ["", "href={null}", "href={undefined}"]) {
    assert.deepEqual(outcomes(link(invalid), "NEXT-LINK-001"), ["violation"], invalid);
  }
});

test("root layout markup descends into wrapper component children while keeping opaque missing tags unknown", () => {
  const layout = (body) =>
    analyze(
      {
        ...nextBase,
        "app/layout.tsx": `
          import { Wrapper } from './wrapper';
          export default function RootLayout({ children }: { children: unknown }) {
            return ${body};
          }
        `,
        "app/page.tsx": `export default function Page() { return <div />; }`,
      },
      packs,
    );
  assert.deepEqual(
    outcomes(layout("<Wrapper><html><body>{children}</body></html></Wrapper>"), "NEXT-LAYOUT-001"),
    ["pass"],
  );
  assert.deepEqual(
    outcomes(layout("<Wrapper><div>{children}</div></Wrapper>"), "NEXT-LAYOUT-001"),
    ["unknown"],
  );
  assert.deepEqual(
    outcomes(layout("<div>hello</div>"), "NEXT-LAYOUT-001"),
    ["violation"],
  );
  const delegated = analyze(
    {
      ...nextBase,
      "shell.tsx": `
        export function SiteShell({ children }: { children: unknown }) {
          return <html><body>{children}</body></html>;
        }
        export function EmptyShell({ children }: { children: unknown }) {
          return <div>{children}</div>;
        }
      `,
      "app/layout.tsx": `
        import { SiteShell } from '../shell';
        export default function RootLayout({ children }: { children: unknown }) {
          return <SiteShell>{children}</SiteShell>;
        }
      `,
      "app/page.tsx": `export default function Page() { return <div />; }`,
    },
    packs,
  );
  assert.deepEqual(outcomes(delegated, "NEXT-LAYOUT-001"), ["pass"]);

  const delegatedMissing = analyze(
    {
      ...nextBase,
      "shell.tsx": `export function EmptyShell({ children }: { children: unknown }) { return <div>{children}</div>; }`,
      "app/layout.tsx": `
        import { EmptyShell } from '../shell';
        export default function RootLayout({ children }: { children: unknown }) {
          return <EmptyShell>{children}</EmptyShell>;
        }
      `,
      "app/page.tsx": `export default function Page() { return <div />; }`,
    },
    packs,
  );
  assert.deepEqual(outcomes(delegatedMissing, "NEXT-LAYOUT-001"), ["unknown"]);
});

test("JSX presence follows local non-async helper functions whose every return path is guaranteed present", () => {
  const report = analyze(
    {
      ...nextBase,
      "paths.ts": `
        export function safePath(locale: string, slug: string) {
          const suffix = \`/admin\${slug}\`;
          return locale === 'en' ? suffix : \`/\${locale}\${suffix}\`;
        }
        export function fallthrough(flag: boolean) {
          if (flag) return '/ok';
        }
        export function passthrough(x: string | undefined) {
          return x;
        }
        export const arrowSafe = (id: string) => \`/items/\${id}\`;
      `,
      "c.tsx": `
        import Link from 'next/link';
        import { safePath, fallthrough, passthrough, arrowSafe } from './paths';
        declare const locale: string;
        declare const slug: string;
        declare const flag: boolean;
        declare const maybe: string | undefined;
        export const a = <Link href={safePath(locale, slug)} />;
        export const b = <Link href={arrowSafe(slug)} />;
        export const c = <Link href={fallthrough(flag)} />;
        export const d = <Link href={passthrough(maybe)} />;
      `,
    },
    packs,
  );
  const sorted = report.evaluations
    .filter((e) => e.rule === "NEXT-LINK-001")
    .sort((x, y) => x.line - y.line)
    .map((e) => e.outcome);
  assert.deepEqual(sorted, ["pass", "pass", "unknown", "unknown"]);
});

test("version-pinned config wrapper unwraps inner config and preserves conditional spread precision", () => {
  const make = (intlVersion, wrapperImport, configBody) =>
    analyze(
      {
        "package.json": JSON.stringify({
          dependencies: { next: "16.5.2", "next-intl": intlVersion },
        }),
        "package-lock.json": JSON.stringify({
          packages: {
            "node_modules/next": { version: "16.5.2" },
            "node_modules/next-intl": { version: intlVersion },
          },
        }),
        "next.config.ts": `
          ${wrapperImport}
          const withPlugin = createPlugin('./src/i18n/request.ts');
          const basePath = process.env.BASE_PATH;
          const cfg = ${configBody};
          export default withPlugin(cfg);
        `,
        "app/layout.tsx":
          "export default function L({ children }: any) { return <html><body>{children}</body></html>; }",
        "app/page.tsx": "export default function P() { return <div />; }",
      },
      packs,
    );

  // Exact pinned version: unwraps, marks only conditional basePath unknown, discovers routes!
  const ok = make(
    "4.14.5",
    "import createPlugin from 'next-intl/plugin';",
    "{ ...(basePath ? { basePath } : {}), output: 'standalone' }",
  );
  assert.deepEqual(outcomes(ok, "NEXT-CONFIG-001"), ["inapplicable"]);
  assert.deepEqual(outcomes(ok, "NEXT-CONFIG-003"), ["unknown"]);
  assert.deepEqual(outcomes(ok, "NEXT-EXPORT-001"), ["inapplicable"]);
  assert.deepEqual(outcomes(ok, "NEXT-LAYOUT-001"), ["pass"]);

  // Wrong locked version: refuses to unwrap (all config fields stay unknown).
  const wrongVer = make(
    "4.15.0",
    "import createPlugin from 'next-intl/plugin';",
    "{ output: 'standalone' }",
  );
  assert.deepEqual(outcomes(wrongVer, "NEXT-CONFIG-001"), ["unknown"]);
  assert.deepEqual(outcomes(wrongVer, "NEXT-LAYOUT-001"), ["unknown"]);

  // Unknown wrapper package: refuses to unwrap.
  const unknownPkg = make(
    "4.14.5",
    "import createPlugin from 'unknown-plugin';",
    "{ output: 'standalone' }",
  );
  assert.deepEqual(outcomes(unknownPkg, "NEXT-CONFIG-001"), ["unknown"]);

  // Short-circuit conditional spread only marks its own key uncertain.
  const shortCircuit = make(
    "4.14.5",
    "import createPlugin from 'next-intl/plugin';",
    "{ ...(basePath && { distDir: '.custom' }), output: 'standalone' }",
  );
  assert.deepEqual(outcomes(shortCircuit, "NEXT-CONFIG-002"), ["unknown"]);
  assert.deepEqual(outcomes(shortCircuit, "NEXT-CONFIG-001"), ["inapplicable"]);
});

test("compare blocks a newly added self-dependency on an already-scanned owner despite an opaque external import", () => {
  const before = analyze(
    {
      ...nestBase,
      "app.ts": `
        import { Injectable, Module } from '@nestjs/common';
        import { NestFactory } from '@nestjs/core';
        import { ExtMod } from 'ext-pkg';
        @Injectable() class Svc {}
        @Module({ imports: [ExtMod.forRoot()], providers: [Svc] }) class AppModule {}
        void NestFactory.create(AppModule);
      `,
    },
    packs,
  );
  const after = analyze(
    {
      ...nestBase,
      "app.ts": `
        import { Injectable, Module } from '@nestjs/common';
        import { NestFactory } from '@nestjs/core';
        import { ExtMod } from 'ext-pkg';
        @Injectable() class Svc { constructor(private self: Svc) {} }
        @Module({ imports: [ExtMod.forRoot()], providers: [Svc] }) class AppModule {}
        void NestFactory.create(AppModule);
      `,
    },
    packs,
  );
  const diff = compare(before, after);
  assert.deepEqual(diff.added.map((f) => f.rule), ["NEST-DI-009"]);
  assert.deepEqual(diff.uncertain.map((f) => f.rule), []);

  // A previously unseen module revealed when replacing an opaque import stays uncertain.
  const revealed = analyze(
    {
      ...nestBase,
      "app.ts": `
        import { Injectable, Module } from '@nestjs/common';
        import { NestFactory } from '@nestjs/core';
        @Injectable() class Svc {}
        @Injectable() class Hidden { constructor(private self: Hidden) {} }
        @Module({ providers: [Hidden] }) class RevealedModule {}
        @Module({ imports: [RevealedModule], providers: [Svc] }) class AppModule {}
        void NestFactory.create(AppModule);
      `,
    },
    packs,
  );
  const revealedDiff = compare(before, revealed);
  assert.deepEqual(revealedDiff.added, []);
  assert.deepEqual(revealedDiff.uncertain.map((f) => f.rule), ["NEST-DI-009"]);
});

test("guaranteedPresent supports repeated shared bindings and helper calls across branches without breaking cycle guard", () => {
  const report = analyze(
    {
      ...nextBase,
      "c.tsx": `
        import Link from 'next/link';
        declare const flag: boolean;
        declare const id: string;
        const shared = \`/items/\${id}\`;
        const helper = () => \`/h/\${id}\`;
        function rec(): string { return rec(); }
        export const a = <Link href={flag ? shared : shared} />;
        export const b = <Link href={flag ? helper() : helper()} />;
        export const c = <Link href={rec()} />;
      `,
    },
    packs,
  );
  const sorted = report.evaluations
    .filter((e) => e.rule === "NEXT-LINK-001")
    .sort((x, y) => x.line - y.line)
    .map((e) => e.outcome);
  assert.deepEqual(sorted, ["pass", "pass", "unknown"]);
});

test("join preserves conditional maybe keys across branches", () => {
  const report = analyze(
    {
      ...nextBase,
      "next.config.ts": `
        declare const cond: boolean;
        declare const flag: boolean;
        const bp = process.env.BP;
        const cfg = cond
          ? { ...(flag ? { basePath: bp } : {}), output: 'standalone' }
          : { output: 'standalone' };
        export default cfg;
      `,
    },
    packs,
  );
  assert.deepEqual(outcomes(report, "NEXT-CONFIG-003"), ["unknown"]);
  assert.deepEqual(outcomes(report, "NEXT-CONFIG-001"), ["inapplicable"]);
});

test("root layout markup does not trust a local shell with an early conditional return", () => {
  const report = analyze(
    {
      ...nextBase,
      "shell.tsx": `
        declare const ok: boolean;
        export function BranchyShell({ children }: { children: unknown }) {
          if (!ok) return <div>error</div>;
          return <html><body>{children}</body></html>;
        }
      `,
      "app/layout.tsx": `
        import { BranchyShell } from '../shell';
        export default function RootLayout({ children }: { children: unknown }) {
          return <BranchyShell>{children}</BranchyShell>;
        }
      `,
      "app/page.tsx": "export default function Page() { return <div />; }",
    },
    packs,
  );
  assert.deepEqual(outcomes(report, "NEXT-LAYOUT-001"), ["unknown"]);
});

test("view flow supports if guards with early returns across markup and placement checks", () => {
  const clientPage = analyze(
    {
      ...nextBase,
      "app/page.tsx": `
        'use client';
        import { Loading } from './loading';
        import { Main } from './main';
        declare const ready: boolean;
        export default function Page() {
          if (!ready) return <Loading />;
          return <Main />;
        }
      `,
    },
    packs,
  );
  assert.deepEqual(outcomes(clientPage, "NEXT-SCRIPT-001"), ["inapplicable"]);

  const badRoot = analyze(
    {
      ...nextBase,
      "app/layout.tsx": `
        declare const ok: boolean;
        export default function RootLayout({ children }: { children: unknown }) {
          if (!ok) return <div>missing</div>;
          return <html><body>{children}</body></html>;
        }
      `,
      "app/page.tsx": "export default function Page() { return <div />; }",
    },
    packs,
  );
  assert.deepEqual(outcomes(badRoot, "NEXT-LAYOUT-001"), ["violation"]);

  const guardedRoot = analyze(
    {
      ...nextBase,
      "app/layout.tsx": `
        declare const ok: boolean;
        export default function RootLayout({ children }: { children: unknown }) {
          if (!ok) throw new Error('bad');
          return <html><body>{children}</body></html>;
        }
      `,
      "app/page.tsx": "export default function Page() { return <div />; }",
    },
    packs,
  );
  assert.deepEqual(outcomes(guardedRoot, "NEXT-LAYOUT-001"), ["pass"]);
});

test("flow analysis follows const handler aliases and single-return higher-order wrappers", () => {
  const report = analyze(
    {
      ...nextBase,
      "wrap.ts": `
        export function withWrap(fn: () => Response) {
          return () => fn();
        }
      `,
      "app/api/route.ts": `
        import { updateTag } from 'next/cache';
        import { withWrap } from '../../wrap';
        function notFound() { return new Response(null, { status: 404 }); }
        export const DELETE = notFound;
        export const GET = withWrap(() => new Response('ok'));
        export const POST = withWrap(() => { updateTag('x'); return new Response('ok'); });
      `,
    },
    packs,
  );
  const byRule = (rule) =>
    report.evaluations
      .filter((e) => e.rule === rule)
      .sort((a, b) => a.line - b.line)
      .map((e) => e.outcome);
  // DELETE passes, GET passes, POST triggers violation for updateTag
  assert.deepEqual(byRule("NEXT-ISR-001"), ["pass", "pass", "violation"]);
  assert.ok(outcomes(report, "NEXT-HANDLER-001").includes("pass"));
});

test("tsconfig extends resolves decorator metadata from a parent base config and rejects cycles", () => {
  const files = {
    "tsconfig.base.json": JSON.stringify({
      compilerOptions: {
        experimentalDecorators: true,
        emitDecoratorMetadata: true,
      },
    }),
    "apps/api/package.json": nestBase["package.json"],
    "apps/api/package-lock.json": nestBase["package-lock.json"],
    "apps/api/tsconfig.json": JSON.stringify({
      extends: "../../tsconfig.base.json",
      compilerOptions: { outDir: "./dist" },
    }),
    "apps/api/app.ts": `
      import { Injectable, Module } from '@nestjs/common';
      import { NestFactory } from '@nestjs/core';
      @Injectable() class Repo {}
      @Injectable() class Service { constructor(private r: Repo) {} }
      @Module({ providers: [Repo, Service] }) class AppModule {}
      void NestFactory.create(AppModule);
    `,
  };
  const report = analyze(files, packs);
  assert.deepEqual(outcomes(report, "NEST-DI-006"), ["pass"]);
  assert.deepEqual(outcomes(report, "NEST-DI-009"), ["pass"]);

  assert.throws(
    () =>
      analyze(
        {
          ...files,
          "tsconfig.base.json": JSON.stringify({
            extends: "./apps/api/tsconfig.json",
          }),
        },
        packs,
      ),
    /Cyclic/,
  );
});

test("step budget is metered per consumer so sibling packages do not starve each other", () => {
  const makePkg = (dir, count) => {
    const out = { [`${dir}/package.json`]: JSON.stringify({ name: dir }) };
    for (let i = 0; i < count; i++) {
      out[`${dir}/f${i}.ts`] = `export const v${i} = ${i} + 1; export function fn${i}(x: number) { return x + ${i}; }`;
    }
    return out;
  };
  const single = { ...makePkg("a", 40) };
  // Find a budget tight enough that 1 consumer passes but 2x would exceed it if shared.
  let low = 100, high = 200000;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    try {
      analyze(single, packs, { budget: mid });
      high = mid;
    } catch {
      low = mid + 1;
    }
  }
  const perConsumerBudget = Math.floor(low * 1.2);
  assert.doesNotThrow(() =>
    analyze({ ...makePkg("a", 40), ...makePkg("b", 40) }, packs, {
      budget: perConsumerBudget,
    }),
  );
  assert.throws(
    () => analyze(single, packs, { budget: low - 1 }),
    /Analysis budget exceeded/,
  );
});

test("cli check --summary reports aggregate outcome counts and percentages", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "code-assist-summary-"));
  try {
    fs.mkdirSync(path.join(dir, ".code-assist"));
    fs.writeFileSync(
      path.join(dir, ".code-assist/config.json"),
      JSON.stringify({ enabled: true, documentation: false }),
    );
    fs.writeFileSync(path.join(dir, "package.json"), nextBase["package.json"]);
    fs.writeFileSync(path.join(dir, "package-lock.json"), nextBase["package-lock.json"]);
    fs.writeFileSync(
      path.join(dir, "c.tsx"),
      "import Link from 'next/link'; export const a = <Link href='/ok' />;",
    );
    const cli = path.resolve(__dirname, "../plugins/claude/dist/cli.cjs");
    const out = execFileSync(process.execPath, [cli, "check", "--summary"], {
      cwd: dir,
      encoding: "utf8",
    });
    const parsed = JSON.parse(out);
    assert.equal(parsed.totals.pass, 1);
    assert.equal(parsed.totals.unknown, 0);
    assert.equal(parsed.totals.violation, 0);
    assert.equal(
      parsed.totals.passPercent,
      Math.round((parsed.totals.pass * 1000) / parsed.totals.total) / 10,
    );
    assert.equal(parsed.totals.unknownPercent, 0);
    assert.ok(Array.isArray(parsed.byScope));
    assert.ok(Array.isArray(parsed.topUnknownReasons));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
