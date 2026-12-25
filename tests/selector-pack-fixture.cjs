const orm =
  "import { EntitySchema, MikroORM } from '@mikro-orm/core'; import { SqliteDriver } from '@mikro-orm/sqlite'; const Book = new EntitySchema({ name: 'Book', properties: { id: { type: 'number', primary: true } } })";
const entitySchema = "import { EntitySchema } from '@mikro-orm/core'";
const collection =
  "import { ArrayCollection, Collection } from '@mikro-orm/core'; const owner = { id: 1 }";
const query =
  "import { useQuery, useSuspenseQuery, useInfiniteQuery, useSuspenseInfiniteQuery, usePrefetchQuery, usePrefetchInfiniteQuery, useMutation, useQueries, useSuspenseQueries, useIsFetching, useIsMutating, queryOptions, infiniteQueryOptions, hashKey, hashQueryKey } from '@tanstack/react-query'";
const router =
  "import { createRoute, createRootRoute, createRouter, Router, RootRoute, RouterProvider, RouterContextProvider, getRouteApi, createLazyRoute, createLink, redirect, notFound, createRouteMask, lazyRouteComponent } from '@tanstack/react-router'";
const zod = "import { z } from 'zod'";
const zodV4 = "import { z } from 'zod/v4'";
const zodNamespace = "import * as z from 'zod'";
const zodV4Namespace = "import * as z from 'zod/v4'";
const pgBoss = "import { PgBoss as Queue } from 'pg-boss'";
const rxjs = "import { defer, firstValueFrom, lastValueFrom, of, pluck, throwError, timeout, timeoutWith } from 'rxjs'";
const i18nextPack = "import i18next from 'i18next'; const backend = { type: 'backend', init: () => {} }";
const reactI18nextPack = "import { I18nextProvider } from 'react-i18next'; const instance = {} as any; const App = () => null";
const openapiFetch = "import { createClient, wrapAsPathBasedClient, createFinalURL, removeTrailingSlash } from 'openapi-fetch'; const client = createClient(); const urlOptions = { baseUrl: '', querySerializer: (q: any) => '', pathSerializer: (p: any) => p }; const baseUrl = '/api/'";
const openapiReactQuery = "import createClient from 'openapi-react-query'; const fetchClient = {} as any";
const nodemailerPack = "import nodemailer from 'nodemailer'; const mailOptions = { host: 'smtp.example.com' }";
const supertestPack = "import request, { agent } from 'supertest'; const app = () => {}";
const drizzlePg = "import { pgTable, integer } from 'drizzle-orm/pg-core'; declare const columns: any";
const drizzleMysql = "import { mysqlTable, int } from 'drizzle-orm/mysql-core'; declare const columns: any";
const drizzleSqlite = "import { sqliteTable, integer } from 'drizzle-orm/sqlite-core'; declare const columns: any";
const drizzleSql = "import { relations, sql } from 'drizzle-orm'; declare const users: any; declare const map: any";
const ioredisPack = "import Redis, { Cluster } from 'ioredis'; const redis = new Redis()";
const pgPack = "import { Client, Pool } from 'pg'; const client = new Client(); const pool = new Pool()";
const rhfPack = "import { Controller, useController, useFieldArray } from 'react-hook-form'";
const prismaPack = "import { PrismaClient, Prisma } from '@prisma/client'; const prisma = new PrismaClient()";
const queue =
  "import * as queue from 'pg-boss'; const boss = new queue.PgBoss('postgres://localhost/jobs')";
const vite = "import * as vite from 'vite'";
const viteMerge =
  vite + "; const asCallback = (base: string) => () => ({ base })";
const react =
  "import React, { createElement as element, cloneElement as clone, memo as wrap } from 'react'; import * as ReactNS from 'react'; const Card = () => null";
const reactDomClient =
  "import Client, { createRoot as mount, hydrateRoot as hydrate } from 'react-dom/client'; import * as ClientNS from 'react-dom/client'; const container = document.createElement('div')";
const reactDom =
  "import ReactDOM, { createPortal as portal } from 'react-dom'; import * as DOMNS from 'react-dom'; const container = document.createElement('div')";
const reactHooks =
  react +
  "; const Context = React.createContext(0); const reduce = (value: number) => value + 1; const read = () => 1; const subscribe = () => () => {}";
const reactLegacyDOM =
  reactDom +
  "; import { render, hydrate, unmountComponentAtNode, findDOMNode } from 'react-dom'; import { createRoot, hydrateRoot } from 'react-dom/client'";
const reactLegacyServer =
  "import Server, { renderToNodeStream } from 'react-dom/server'; import * as ServerNS from 'react-dom/server'";
const reactLegacyTests =
  "import TestUtils, { isElement, Simulate } from 'react-dom/test-utils'; import * as TestUtilsNS from 'react-dom/test-utils'; import { act, isValidElement } from 'react'";
const form =
  "import { useForm, useField, createFormHook, formOptions, Field, FormApi } from '@tanstack/react-form'; const form = new FormApi({})";
const table =
  "import { useTable, tableOptions, createTableHook, createCoreRowModel, useReactTable, getCoreRowModel } from '@tanstack/react-table'";
const vitest =
  "import { vi, beforeEach, afterEach, beforeAll, afterAll, bench, test, describe, it, suite } from 'vitest'; const worker = { run: () => {} }";

const nestModule = "import { Module } from '@nestjs/common'; ";
const inModule = (entry) =>
  "@Module({ imports: [" + entry + "] }) export class A {}";
const documentBuilder =
  "import { DocumentBuilder } from '@nestjs/swagger'; const builder = new DocumentBuilder()";
const throttle = "import { Throttle } from '@nestjs/throttler'";
const gateway = "import { WebSocketGateway } from '@nestjs/websockets'";
// Rules that a pack limits to certain files need an example in such a file.
const locations = {
  "NEXT-ROUTER-001": (index) => `app/selector-router-${index}/page.tsx`,
  "SVELTEKIT-002": (index) => `src/routes/error-${index}/+page.server.ts`,
  "SVELTEKIT-003": (index) => `src/routes/redirect-${index}/+page.server.ts`,
};

const reactHookCases = [
  [
    "REACT-005",
    "React.useContext()",
    "React.useContext(Context)",
    "ReactNS.useContext(input() ? Context : undefined)",
  ],
  [
    "REACT-006",
    "React.use(null)",
    "React.use(Promise.resolve(1))",
    "ReactNS.use(input() ? Context : undefined)",
  ],
  [
    "REACT-011",
    "React.useReducer(undefined, 0)",
    "React.useReducer(reduce, 0)",
    "ReactNS.useReducer(input() ? reduce : undefined, 0)",
  ],
  [
    "REACT-012",
    "React.useActionState(null, 0)",
    "React.useActionState(reduce, 0)",
    "ReactNS.useActionState(input() ? reduce : undefined, 0)",
  ],
  [
    "REACT-013",
    "React.useSyncExternalStore(undefined, read)",
    "React.useSyncExternalStore(subscribe, read)",
    "ReactNS.useSyncExternalStore(input() ? subscribe : undefined, read)",
  ],
  [
    "REACT-014",
    "React.useSyncExternalStore(subscribe)",
    "React.useSyncExternalStore(subscribe, read)",
    "ReactNS.useSyncExternalStore(subscribe, input() ? read : undefined)",
  ],
  [
    "REACT-015",
    "React.useImperativeHandle(null)",
    "React.useImperativeHandle(null, () => ({}), null)",
    "ReactNS.useImperativeHandle(null, input() ? () => ({}) : undefined)",
  ],
  [
    "REACT-016",
    "React.useEffect()",
    "React.useLayoutEffect(() => {}, null)",
    "ReactNS.useInsertionEffect(input() ? () => {} : undefined)",
  ],
  [
    "REACT-017",
    "React.useMemo(null, [])",
    "React.useMemo(read, null)",
    "ReactNS.useMemo(input() ? read : undefined, [])",
  ],
].map(([id, ...calls]) => [
  id,
  reactHooks,
  ...calls.map((call) => `function Sample() { ${call}; return null; }`),
]);

const reactResourceCases = [
  ["REACT-DOM-013", "prefetchDNS", "https://assets.example", ""],
  ["REACT-DOM-014", "preconnect", "https://assets.example", ""],
  ["REACT-DOM-015", "preload", "/asset.js", ", { as: 'script' }"],
  ["REACT-DOM-017", "preloadModule", "/entry.js", ", null"],
  ["REACT-DOM-018", "preinit", "/asset.css", ", { as: 'style' }"],
  ["REACT-DOM-020", "preinitModule", "/entry.js", ", null"],
].map(([id, method, href, options]) => [
  id,
  reactDom,
  `ReactDOM.${method}(''${options})`,
  `DOMNS.${method}('${href}'${options})`,
  `DOMNS.${method}(input()${options})`,
]);

const namedZodCases = [
  [
    "ZOD-001",
    "ZOD-004",
    "z.record(new z.ZodString({ type: 'string' }))",
    "z.record(new z.ZodString({ type: 'string' }), new z.ZodString({ type: 'string' }))",
    "z.record(new z.ZodString({ type: 'string' }), input() ? new z.ZodString({ type: 'string' }) : undefined)",
  ],
  [
    "ZOD-007",
    "ZOD-010",
    "z.codec(new z.ZodString({ type: 'string' }), new z.ZodString({ type: 'string' }), {})",
    "z.codec(new z.ZodString({ type: 'string' }), new z.ZodString({ type: 'string' }), { decode: (x) => x, encode: (x) => x })",
    "z.codec(new z.ZodString({ type: 'string' }), new z.ZodString({ type: 'string' }), input())",
  ],
  [
    "ZOD-013",
    "ZOD-014",
    "z.lazy(false)",
    "z.lazy(() => z.string())",
    "z.lazy(input())",
  ],
  [
    "ZOD-015",
    "ZOD-016",
    "z.union(false)",
    "z.union([z.string(), z.number()])",
    "z.union(input())",
  ],
  [
    "ZOD-017",
    "ZOD-018",
    "z.tuple(false)",
    "z.tuple([z.string()])",
    "z.tuple(input())",
  ],
  [
    "ZOD-019",
    "ZOD-020",
    "z.discriminatedUnion(null, [z.object({ kind: z.literal('book') })])",
    "z.discriminatedUnion('', [z.object({ '': z.literal('book') })])",
    "z.discriminatedUnion(input(), [z.object({ kind: z.literal('book') })])",
  ],
  [
    "ZOD-021",
    "ZOD-022",
    "z.discriminatedUnion('kind', false)",
    "z.discriminatedUnion('kind', [z.object({ kind: z.literal('book') })])",
    "z.discriminatedUnion('kind', input())",
  ],
  [
    "ZOD-023",
    "ZOD-024",
    "z.preprocess(false, new z.ZodString({ type: 'string' }))",
    "z.preprocess((x) => String(x), new z.ZodString({ type: 'string' }))",
    "z.preprocess(input(), new z.ZodString({ type: 'string' }))",
  ],
  [
    "ZOD-025",
    "ZOD-026",
    "z.preprocess((x) => String(x))",
    "z.preprocess((x) => String(x), new z.ZodString({ type: 'string' }))",
    "z.preprocess((x) => String(x), input() ? z.string() : undefined)",
  ],
  [
    "ZOD-027",
    "ZOD-028",
    "z.object('name')",
    "z.object({ name: z.string() })",
    "z.object(input())",
  ],
  [
    "ZOD-029",
    "ZOD-030",
    "z.enum(null)",
    "z.enum(['book'])",
    "z.enum(input() ? ['book'] : undefined)",
  ],
  [
    "ZOD-031",
    "ZOD-032",
    "z.array()",
    "z.array(new z.ZodString({ type: 'string' }))",
    "z.array(input() ? z.string() : undefined)",
  ],
  [
    "ZOD-033",
    "ZOD-034",
    "z.promise(null)",
    "z.promise(new z.ZodString({ type: 'string' }))",
    "z.promise(input() ? z.string() : undefined)",
  ],
  [
    "ZOD-035",
    "ZOD-036",
    "z.map(null, new z.ZodString({ type: 'string' }))",
    "z.map(new z.ZodString({ type: 'string' }), new z.ZodString({ type: 'string' }))",
    "z.map(input() ? z.string() : undefined, new z.ZodString({ type: 'string' }))",
  ],
  [
    "ZOD-037",
    "ZOD-038",
    "z.map(new z.ZodString({ type: 'string' }))",
    "z.map(new z.ZodString({ type: 'string' }), new z.ZodString({ type: 'string' }))",
    "z.map(new z.ZodString({ type: 'string' }), input() ? z.string() : undefined)",
  ],
  [
    "ZOD-039",
    "ZOD-040",
    "z.set()",
    "z.set(new z.ZodString({ type: 'string' }))",
    "z.set(input() ? z.string() : undefined)",
  ],
  [
    "ZOD-041",
    "ZOD-042",
    "z.ostring()",
    "z.string().optional()",
    "input().ostring()",
  ],
  [
    "ZOD-049",
    "ZOD-050",
    "z.function('name')",
    "z.function({ input: [z.string()], output: z.string() })",
    "z.function(input())",
  ],
];

const namespaceZodCases = [
  [
    "ZOD-043",
    "ZOD-044",
    "z.ZodString.create()",
    "z.string()",
    "input().ZodString.create()",
  ],
  [
    "ZOD-051",
    "ZOD-052",
    "z.ZodObject.create()",
    "z.object({})",
    "input().ZodObject.create()",
  ],
  [
    "ZOD-053",
    "ZOD-054",
    "z.ZodPromise.create()",
    "z.promise(z.string())",
    "input().ZodPromise.create()",
  ],
  [
    "ZOD-045",
    "ZOD-046",
    "new z.ZodEffects({})",
    "z.string().transform((x) => x)",
    "new (input().ZodEffects)({})",
  ],
  [
    "ZOD-047",
    "ZOD-048",
    "new z.ZodBranded({})",
    "z.string().brand()",
    "new (input().ZodBranded)({})",
  ],
];

function bothZodImports(cases, root, v4) {
  return cases.flatMap(([rootId, v4Id, ...examples]) => [
    [rootId, root, ...examples],
    [v4Id, v4, ...examples],
  ]);
}
const cases = [
  [
    "MIKRO-005",
    orm,
    "MikroORM.initSync({})",
    "MikroORM.init({ driver: SqliteDriver, dbName: ':memory:', entities: [Book] })",
    "input().initSync({})",
  ],
  [
    "MIKRO-006",
    entitySchema,
    "new EntitySchema()",
    "new EntitySchema({ name: 'Book' })",
    "new EntitySchema(input())",
  ],
  [
    "MIKRO-007",
    collection,
    "new ArrayCollection(owner)",
    "new Collection(owner)",
    "new (input())(owner)",
  ],
  [
    "TQ-QUERY-001",
    query,
    "useQuery(['items'], () => [])",
    "useQuery({ queryKey: ['items'], queryFn: async () => [] })",
    "useQuery(input())",
  ],
  [
    "TQ-QUERY-003",
    query,
    "useSuspenseQuery([])",
    "useSuspenseQuery({ queryKey: ['items'], queryFn: async () => [] })",
    "useSuspenseQuery(input())",
  ],
  [
    "TQ-QUERY-004",
    query,
    "usePrefetchQuery([])",
    "usePrefetchQuery({ queryKey: ['items'], queryFn: async () => [] })",
    "usePrefetchQuery(input())",
  ],
  [
    "TQ-QUERY-005",
    query,
    "queryOptions([])",
    "infiniteQueryOptions({ queryKey: ['items'], queryFn: async () => [], initialPageParam: 0, getNextPageParam: () => null })",
    "queryOptions(input())",
  ],
  [
    "TQ-QUERY-006",
    query,
    "queryOptions({ queryKey: 'items' })",
    "queryOptions({ queryKey: ['items'], queryFn: async () => [] })",
    "queryOptions(input())",
  ],
  [
    "TQ-QUERY-007",
    query,
    "useQueries({ queries: 1 })",
    "useQueries({ queries: [] })",
    "useQueries(input())",
  ],
  [
    "TQ-QUERY-008",
    query,
    "useInfiniteQuery({ queryKey: ['items'], initialPageParam: 0, getNextPageParam: true })",
    "useInfiniteQuery({ queryKey: ['items'], queryFn: async () => [], initialPageParam: 0, getNextPageParam: () => null })",
    "useInfiniteQuery(input())",
  ],
  [
    "TQ-QUERY-009",
    query,
    "hashQueryKey(['items'])",
    "hashKey(['items'])",
    "input()(['items'])",
  ],
  [
    "TQ-QUERY-010",
    query,
    "useIsFetching(['items'])",
    "useIsFetching()",
    "useIsFetching(input())",
  ],
  [
    "TQ-QUERY-011",
    query,
    "useQueries([])",
    "useQueries({ queries: [] })",
    "useQueries(input())",
  ],
  [
    "TQ-ROUTER-004",
    router,
    "createRouter({})",
    "createRouter({ routeTree: new RootRoute() })",
    "createRouter(input())",
  ],
  [
    "TQ-ROUTER-005",
    router,
    "const view = <RouterProvider />",
    "const view = <RouterProvider router={new Router({ routeTree: createRootRoute() })} />",
    "const view = <RouterProvider {...input()} />",
  ],
  [
    "TQ-ROUTER-006",
    router,
    "getRouteApi('')",
    "getRouteApi('/items')",
    "getRouteApi(input())",
  ],
  [
    "TQ-ROUTER-007",
    router,
    "createLink()",
    "createLink('button')",
    "createLink(input())",
  ],
  [
    "TQ-ROUTER-008",
    router,
    "redirect()",
    "redirect({ to: '/items' })",
    "redirect(input())",
  ],
  [
    "TQ-ROUTER-009",
    router,
    "notFound(null)",
    "notFound()",
    "notFound(input())",
  ],
  [
    "TQ-ROUTER-010",
    router,
    "createRouter([])",
    "createRouter({ routeTree: new RootRoute() })",
    "createRouter(input())",
  ],
  [
    "TQ-ROUTER-011",
    router,
    "createRoute([])",
    "createRoute({ path: '/items', getParentRoute: () => createRootRoute() })",
    "createRoute(input())",
  ],
  [
    "TQ-ROUTER-012",
    router,
    "createRouteMask([])",
    "createRouteMask({ routeTree: createRootRoute(), from: '/', to: '/' })",
    "createRouteMask(input())",
  ],
  [
    "TQ-ROUTER-013",
    router,
    "lazyRouteComponent(3)",
    "lazyRouteComponent(async () => ({ default: () => null }))",
    "lazyRouteComponent(input())",
  ],
  ...bothZodImports(namedZodCases, zod, zodV4),
  ...bothZodImports(namespaceZodCases, zodNamespace, zodV4Namespace),
  [
    "PGBOSS-001",
    pgBoss,
    "new Queue()",
    "new Queue(input())",
    "new Queue(input() ? 'postgres://localhost/jobs' : undefined)",
  ],
  [
    "PGBOSS-002",
    queue,
    "await boss.send()",
    "await boss.send({ name: 'reports' })",
    "await boss.send(input() ? 'reports' : undefined)",
  ],
  [
    "PGBOSS-003",
    queue,
    "await boss.work(undefined, async () => {})",
    "await boss.work('reports', async () => {})",
    "await boss.work(input() ? 'reports' : undefined, async () => {})",
  ],
  [
    "PGBOSS-004",
    queue,
    "await boss.schedule('reports', '')",
    "await boss.schedule('reports', '0 * * * *')",
    "await boss.schedule('reports', input())",
  ],
  [
    "PGBOSS-005",
    queue,
    "await boss.insert('reports', false)",
    "await boss.insert('reports', [{ data: { count: 1 } }])",
    "await boss.insert('reports', input())",
  ],
  [
    "VITE-001",
    viteMerge,
    "vite.mergeConfig(asCallback('/'), {})",
    "vite.mergeConfig({ root: 'frontend' }, {})",
    "vite.mergeConfig(input(), {})",
  ],
  [
    "VITE-002",
    viteMerge,
    "vite.mergeConfig({}, asCallback('/'))",
    "vite.mergeConfig({}, { base: '/' })",
    "vite.mergeConfig({}, input())",
  ],
  [
    "VITE-003",
    vite,
    "await vite.resolveConfig(undefined, 'serve')",
    "await vite.resolveConfig(vite.defineConfig({}), 'serve')",
    "await vite.resolveConfig(input() ? {} : undefined, 'serve')",
  ],
  [
    "VITE-004",
    vite,
    "vite.loadEnv('development')",
    "vite.loadEnv('development', false)",
    "vite.loadEnv('development', input() ? '/frontend' : undefined)",
  ],
  [
    "REACT-001",
    react,
    "element()",
    "React.createElement(input() ? Card : 'section')",
    "ReactNS.createElement(input() ? Card : undefined)",
  ],
  [
    "REACT-002",
    react,
    "clone(null)",
    "React.cloneElement(<section />)",
    "ReactNS.cloneElement(input() ? <section /> : undefined)",
  ],
  [
    "REACT-003",
    react,
    "wrap()",
    "React.memo(Card)",
    "ReactNS.memo(input() ? Card : undefined)",
  ],
  [
    "REACT-DOM-001",
    reactDomClient,
    "mount(null)",
    "Client.createRoot(document.createElement('div'))",
    "ClientNS.createRoot(input() ? container : undefined)",
  ],
  [
    "REACT-DOM-002",
    reactDomClient,
    "hydrate(undefined, <section />)",
    "Client.hydrateRoot(container, null)",
    "ClientNS.hydrateRoot(input() ? container : null, <section />)",
  ],
  [
    "REACT-DOM-003",
    reactDom,
    "portal(<section />)",
    "ReactDOM.createPortal(null, document.createElement('div'))",
    "DOMNS.createPortal(<section />, input() ? container : undefined)",
  ],
  [
    "REACT-004",
    react,
    "React.createFactory(Card)",
    "React.createElement(Card)",
    "input().createFactory(Card)",
  ],
  ...reactHookCases,
  [
    "REACT-007",
    react,
    "React.lazy()",
    "React.lazy(async () => ({ default: Card }))",
    "ReactNS.lazy(input() ? async () => ({ default: Card }) : undefined)",
  ],
  [
    "REACT-008",
    react,
    "React.forwardRef(null)",
    "React.forwardRef((_props, _ref) => <section />)",
    "ReactNS.forwardRef(input() ? (_props, _ref) => <section /> : undefined)",
  ],
  [
    "REACT-009",
    react,
    "React.startTransition()",
    "React.startTransition(() => {})",
    "ReactNS.startTransition(input() ? () => {} : undefined)",
  ],
  [
    "REACT-010",
    react,
    "React.cache(null)",
    "React.cache(() => 1)",
    "ReactNS.cache(input() ? () => 1 : undefined)",
  ],
  [
    "REACT-DOM-004",
    reactLegacyDOM,
    "render(<section />, container)",
    "createRoot(container).render(<section />)",
    "input().render(<section />, container)",
  ],
  [
    "REACT-DOM-005",
    reactLegacyDOM,
    "DOMNS.hydrate(<section />, container)",
    "hydrateRoot(container, <section />)",
    "input().hydrate(<section />, container)",
  ],
  [
    "REACT-DOM-006",
    reactLegacyDOM,
    "ReactDOM.unmountComponentAtNode(container)",
    "createRoot(container).unmount()",
    "input().unmountComponentAtNode(container)",
  ],
  [
    "REACT-DOM-007",
    reactLegacyDOM,
    "findDOMNode(container)",
    "container.querySelector('section')",
    "input().findDOMNode(container)",
  ],
  [
    "REACT-DOM-008",
    reactLegacyServer,
    "renderToNodeStream(<section />)",
    "Server.renderToPipeableStream(<section />)",
    "input().renderToNodeStream(<section />)",
  ],
  [
    "REACT-DOM-009",
    reactLegacyServer,
    "ServerNS.renderToStaticNodeStream(<section />)",
    "Server.renderToStaticMarkup(<section />)",
    "input().renderToStaticNodeStream(<section />)",
  ],
  [
    "REACT-DOM-010",
    reactLegacyTests,
    "TestUtils.act(() => {})",
    "act(() => {})",
    "input().act(() => {})",
  ],
  [
    "REACT-DOM-011",
    reactLegacyTests,
    "isElement(<section />)",
    "isValidElement(<section />)",
    "input().isElement(<section />)",
  ],
  [
    "REACT-DOM-012",
    reactLegacyTests,
    "TestUtilsNS.Simulate.click(document.createElement('button'))",
    "document.createElement('button').click()",
    "input().Simulate.click(document.createElement('button'))",
  ],
  ...reactResourceCases,
  [
    "REACT-DOM-016",
    reactDom,
    "ReactDOM.preload('/asset.js', null)",
    "DOMNS.preload('/asset.js', { as: 'script' })",
    "DOMNS.preload('/asset.js', input())",
  ],
  [
    "REACT-DOM-019",
    reactDom,
    "ReactDOM.preinit('/asset.css')",
    "DOMNS.preinit('/asset.css', { as: 'style' })",
    "DOMNS.preinit('/asset.css', input())",
  ],
  [
    "REACT-DOM-021",
    reactDom + "; declare function readManagedForm(): HTMLFormElement",
    "ReactDOM.requestFormReset()",
    "DOMNS.requestFormReset(readManagedForm())",
    "DOMNS.requestFormReset(input() ? readManagedForm() : undefined)",
  ],
  [
    "TQ-FORM-001",
    form,
    "useForm([])",
    "useForm({ defaultValues: { name: '' } })",
    "useForm(input())",
  ],
  [
    "TQ-FORM-002",
    form,
    "useField([])",
    "useField({ form: form, name: 'first' })",
    "useField(input())",
  ],
  [
    "TQ-FORM-003",
    form,
    "useField({ name: 'first' })",
    "useField({ form: new FormApi({}), name: 'first' })",
    "useField(input())",
  ],
  [
    "TQ-FORM-004",
    form,
    "const view = <Field name=\"first\" />",
    "const view = <Field form={new FormApi({})} name=\"first\" children={() => null} />",
    "const view = <Field {...input()} />",
  ],
  [
    "TQ-FORM-005",
    form,
    "createFormHook([])",
    "createFormHook({ fieldContext: {}, formContext: {}, fieldComponents: {}, formComponents: {} })",
    "createFormHook(input())",
  ],
  [
    "TQ-FORM-006",
    form,
    "createFormHook({ fieldComponents: {}, formComponents: {} })",
    "createFormHook({ fieldContext: {}, formContext: {}, fieldComponents: {}, formComponents: {} })",
    "createFormHook(input())",
  ],
  [
    "TQ-FORM-007",
    form,
    "formOptions([])",
    "formOptions({ defaultValues: { name: '' } })",
    "formOptions(input())",
  ],
  [
    "TQ-TABLE-001",
    table,
    "useTable([])",
    "useTable({ features: {}, columns: [], data: [] })",
    "useTable(input())",
  ],
  [
    "TQ-TABLE-002",
    table,
    "useTable({ columns: [], data: [] })",
    "useTable({ features: {}, columns: [], data: [] })",
    "useTable(input())",
  ],
  [
    "TQ-TABLE-003",
    table,
    "tableOptions([])",
    "tableOptions({ data: [] })",
    "tableOptions(input())",
  ],
  [
    "TQ-TABLE-004",
    table,
    "createTableHook([])",
    "createTableHook({ features: {} })",
    "createTableHook(input())",
  ],
  [
    "TQ-TABLE-005",
    table,
    "useReactTable({})",
    "useTable({ features: {}, columns: [], data: [] })",
    "input()({})",
  ],
  [
    "TQ-TABLE-006",
    table,
    "getCoreRowModel()",
    "createCoreRowModel()",
    "input()()",
  ],
  [
    "VITEST-001",
    vitest,
    "vi.spyOn(null, 'run')",
    "vi.spyOn(worker, 'run')",
    "vi.spyOn(input() ? worker : undefined, 'run')",
  ],
  [
    "VITEST-002",
    vitest,
    "beforeEach('fail')",
    "beforeEach(() => {})",
    "beforeEach(input())",
  ],
  [
    "VITEST-003",
    vitest,
    "vi.hoisted(null)",
    "vi.hoisted(() => ({ value: 1 }))",
    "vi.hoisted(input())",
  ],
  [
    "VITEST-004",
    vitest,
    "vi.mock()",
    "vi.mock('./module')",
    "vi.mock(input() ? './module' : undefined)",
  ],
  [
    "VITEST-005",
    vitest,
    "bench('sort', () => {})",
    "test('sort', () => {})",
    "input()('sort', () => {})",
  ],
  [
    "VITEST-006",
    vitest,
    "test.sequential('a', () => {})",
    "test('a', { concurrent: false }, () => {})",
    "input().sequential('a', () => {})",
  ],
  ["RXJS-001", rxjs, "pluck()", "pluck('name')", "pluck(input() ? 'name' : undefined)"],
  ["RXJS-002", rxjs, "timeout()", "timeout(1000)", "timeout(input() ? 1000 : undefined)"],
  ["RXJS-003", rxjs, "timeoutWith(undefined, of(1))", "timeoutWith(1000, of(1))", "timeoutWith(input() ? 1000 : undefined, of(1))"],
  ["RXJS-004", rxjs, "timeoutWith(1000)", "timeoutWith(1000, of(1))", "timeoutWith(1000, input() ? of(1) : undefined)"],
  ["RXJS-005", rxjs, "defer()", "defer(() => of(1))", "defer(input() ? () => of(1) : undefined)"],
  ["RXJS-006", rxjs, "firstValueFrom()", "firstValueFrom(of(1))", "firstValueFrom(input() ? of(1) : undefined)"],
  ["RXJS-007", rxjs, "lastValueFrom()", "lastValueFrom(of(1))", "lastValueFrom(input() ? of(1) : undefined)"],
  ["RXJS-008", rxjs, "throwError(123)", "throwError(() => new Error('x'))", "throwError(input())"],
  ["I18NEXT-001", i18nextPack, "i18next.use()", "i18next.use(backend)", "i18next.use(input() ? backend : undefined)"],
  ["I18NEXT-002", i18nextPack, "i18next.addResource('en', 'translation')", "i18next.addResource('en', 'translation', 'title', 'Hello')", "i18next.addResource('en', 'translation', input() ? 'title' : undefined, 'Hello')"],
  ["I18NEXT-003", i18nextPack, "i18next.addResourceBundle('en.translation', { title: 'Hello' })", "i18next.addResourceBundle('en', 'translation', { title: 'Hello' })", "i18next.addResourceBundle('en', input() ? 'translation' : undefined, {})"],
  ["I18NEXT-004", i18nextPack, "i18next.addResources('en.translation', { title: 'Hello' })", "i18next.addResources('en', 'translation', { title: 'Hello' })", "i18next.addResources('en', input() ? 'translation' : undefined, {})"],
  ["REACT-I18NEXT-001", reactI18nextPack, "<I18nextProvider><App /></I18nextProvider>", "<I18nextProvider i18n={instance}><App /></I18nextProvider>", "<I18nextProvider i18n={input() ? instance : undefined}><App /></I18nextProvider>"],
  ["OPENAPI-FETCH-001", openapiFetch, "wrapAsPathBasedClient()", "wrapAsPathBasedClient(client)", "wrapAsPathBasedClient(input() ? client : undefined)"],
  ["OPENAPI-FETCH-002", openapiFetch, "createFinalURL('/pets')", "createFinalURL('/pets', urlOptions)", "createFinalURL('/pets', input() ? urlOptions : undefined)"],
  ["OPENAPI-FETCH-003", openapiFetch, "removeTrailingSlash()", "removeTrailingSlash('/api/')", "removeTrailingSlash(input() ? baseUrl : undefined)"],
  ["OPENAPI-RQ-001", openapiReactQuery, "createClient()", "createClient(fetchClient)", "createClient(input() ? fetchClient : undefined)"],
  ["NODEMAILER-002", nodemailerPack, "nodemailer.createTransport()", "nodemailer.createTransport(mailOptions)", "nodemailer.createTransport(input() ? mailOptions : undefined)"],
  ["SUPERTEST-001", supertestPack, "request()", "request(app)", "request(input() ? app : undefined)"],
  ["SUPERTEST-002", supertestPack, "agent()", "agent(app)", "agent(input() ? app : undefined)"],
  ["NEST-CONFIG-002", 'import { Module } from "@nestjs/common"; import { ConfigModule, registerAs } from "@nestjs/config"; const db = registerAs("db", () => ({}));', "ConfigModule.forFeature();", "ConfigModule.forFeature(db);", "ConfigModule.forFeature(...input());"],
  ["NEST-CONFIG-003", 'import { registerAs } from "@nestjs/config";', 'registerAs("db");', 'registerAs("db", () => ({}));', "registerAs(...input());"],
  ["NEST-OAS-002", 'import { DocumentBuilder } from "@nestjs/swagger"; const b = new DocumentBuilder();', 'b.setTitle("API").addExtension("audience", {}).build();', 'b.setTitle("API").addExtension("x-audience", {}).build();', 'b.setTitle("API").addExtension(input(), {}).build();'],
  ["NEST-JWT-002", 'import { JwtModule } from "@nestjs/jwt";', "JwtModule.register();", 'JwtModule.register({ secret: "s" });', "JwtModule.register(...input());"],
  ["NEST-JWT-003", 'import { JwtModule } from "@nestjs/jwt";', "JwtModule.registerAsync();", "JwtModule.registerAsync({ useFactory: () => ({}) });", "JwtModule.registerAsync(...input());"],
  ["NEST-THROTTLE-002", 'import { Module } from "@nestjs/common"; import { ThrottlerModule } from "@nestjs/throttler";', "@Module({ imports: [ThrottlerModule.forRootAsync()] }) export class A {}", "@Module({ imports: [ThrottlerModule.forRootAsync({ useFactory: () => [] })] }) export class A {}", "@Module({ imports: [ThrottlerModule.forRootAsync(...input())] }) export class A {}"],
  ["NEST-CACHE-002", 'import { Module } from "@nestjs/common"; import { CacheModule } from "@nestjs/cache-manager";', "@Module({ imports: [CacheModule.registerAsync()] }) export class A {}", "@Module({ imports: [CacheModule.registerAsync({ useFactory: () => ({}) })] }) export class A {}", "@Module({ imports: [CacheModule.registerAsync(...input())] }) export class A {}"],
  ["NEST-PASSPORT-002", "import { PassportModule } from '@nestjs/passport';", "PassportModule.registerAsync();", "PassportModule.registerAsync({ useFactory: () => ({}) });", "PassportModule.registerAsync(input() ? { useFactory: () => ({}) } : undefined);"],
  ["NEST-WS-003", "import { SubscribeMessage } from '@nestjs/websockets';", "class G { @SubscribeMessage() on() {} }", "class G { @SubscribeMessage('events') on() {} }", "class G { @SubscribeMessage(input() ? 'events' : undefined) on() {} }"],
  ["NEST-HEALTH-003", "import { DiskHealthIndicator } from '@nestjs/terminus';", "const disk = new DiskHealthIndicator(); disk.checkStorage('disk', { path: '/', threshold: '50GB' });", "const disk = new DiskHealthIndicator(); disk.checkStorage('disk', { path: '/', threshold: '50gb' });", "const disk = new DiskHealthIndicator(); disk.checkStorage('disk', { path: '/', threshold: input() ? '50gb' : undefined });"],
  ["NEST-HEALTH-004", "import { DiskHealthIndicator } from '@nestjs/terminus';", "const disk = new DiskHealthIndicator(); disk.checkStorage('disk');", "const disk = new DiskHealthIndicator(); disk.checkStorage('disk', { path: '/' });", "const disk = new DiskHealthIndicator(); disk.checkStorage('disk', input());"],
  ["NEST-HEALTH-005", "import { FetchHealthIndicator } from '@nestjs/terminus';", "const fetchInd = new FetchHealthIndicator(); fetchInd.pingCheck('x', 'https://example.com', { verify: 'nope' });", "const fetchInd = new FetchHealthIndicator(); fetchInd.pingCheck('x', 'https://example.com', { verify: (r) => r.status === 200 });", "const fetchInd = new FetchHealthIndicator(); fetchInd.pingCheck('x', 'https://example.com', { verify: input() ? (r) => true : undefined });"],
  ["NEST-TEST-002", "import { Test } from '@nestjs/testing';", "Test.createTestingModule();", "Test.createTestingModule({ providers: [] });", "Test.createTestingModule(input());"],
  ["NEST-AXIOS-003", "import { HttpService } from '@nestjs/axios';", "const http = new HttpService(); http.get();", "const http = new HttpService(); http.get('/things');", "const http = new HttpService(); http.get(input() ? '/things' : undefined);"],
  ["NEST-CQRS-003", "import { CommandHandler } from '@nestjs/cqrs';", "class C {} @CommandHandler() class H {}", "class C {} @CommandHandler(C) class H {}", "class C {} @CommandHandler(input()) class H {}"],
  ["NEST-CQRS-004", "import { CommandBus } from '@nestjs/cqrs';", "const bus = new CommandBus(); bus.execute();", "class C {} const bus = new CommandBus(); bus.execute(new C());", "const bus = new CommandBus(); bus.execute(input() ? new C() : undefined);"],
  ["NEST-CQRS-005", "import { QueryBus } from '@nestjs/cqrs';", "const bus = new QueryBus(); bus.execute();", "class Q {} const bus = new QueryBus(); bus.execute(new Q());", "const bus = new QueryBus(); bus.execute(input() ? new Q() : undefined);"],
  ["NEST-STATIC-002", "import { ServeStaticModule } from '@nestjs/serve-static';", "ServeStaticModule.forRoot({ transformIndexHtml: 'nope' });", "ServeStaticModule.forRoot({ transformIndexHtml: (html) => html });", "ServeStaticModule.forRoot({ transformIndexHtml: input() ? (html) => html : undefined });"],
  ["NEST-UPLOAD-002", "import { FastifyAdapter } from '@nestjs/platform-fastify';", "const app = new FastifyAdapter(); app.listen();", "const app = new FastifyAdapter(); app.listen(3000);", "const app = new FastifyAdapter(); app.listen(input() ? 3000 : undefined);"],
  ["NEST-UPLOAD-003", "import { FastifyAdapter } from '@nestjs/platform-fastify';", "const app = new FastifyAdapter(); app.register('nope');", "const app = new FastifyAdapter(); app.register((instance, opts, done) => done());", "const app = new FastifyAdapter(); app.register(input() ? (i, o, d) => d() : undefined);"],
  ["NEST-QUEUE-005", nestModule + "import { BullModule } from '@nestjs/bullmq'", inModule("BullModule.registerQueue('audio')"), inModule("BullModule.registerQueue({ name: 'audio' })"), inModule("BullModule.registerQueue(input())")],
  ["NEST-CONFIG-004", nestModule + "import { ConfigModule } from '@nestjs/config'", inModule("ConfigModule.forRoot({ validate: 'strict' })"), inModule("ConfigModule.forRoot({ validate: (env) => env })"), inModule("ConfigModule.forRoot({ validate: input() })")],
  ["NEST-CONFIG-005", nestModule + "import { ConfigModule } from '@nestjs/config'", inModule("ConfigModule.forRoot({ validationSchema: {} })"), inModule("ConfigModule.forRoot({ validationSchema: { '~standard': { validate: (value) => ({ value }) } } })"), inModule("ConfigModule.forRoot({ validationSchema: input() })")],
  ["NEST-JWT-006", "import { JwtModule } from '@nestjs/jwt'", "JwtModule.register({ secretOrKeyProvider: 'secret' })", "JwtModule.register({ secretOrKeyProvider: () => 'secret' })", "JwtModule.register({ secretOrKeyProvider: input() })"],
  ["NEST-MONGOOSE-003", nestModule + "import { MongooseModule } from '@nestjs/mongoose'", inModule("MongooseModule.forFeatureAsync({ name: 'Cat', useFactory: () => ({}) })"), inModule("MongooseModule.forFeatureAsync([{ name: 'Cat', useFactory: () => ({}) }])"), inModule("MongooseModule.forFeatureAsync(input())")],
  ["NEST-OAS-004", documentBuilder, "builder.addExtension('x-audience', {}, 'servers')", "builder.addExtension('x-audience', {}, 'info')", "builder.addExtension('x-audience', {}, input())"],
  ["NEST-OAS-005", documentBuilder, "builder.addSecurityRequirements('bearer', 'read')", "builder.addSecurityRequirements('bearer', ['read'])", "builder.addSecurityRequirements('bearer', input())"],
  ["NEST-OAS-006", "import { SwaggerModule } from '@nestjs/swagger'; declare const app: any; declare const doc: any", "SwaggerModule.setup('api', app, doc, { patchDocumentOnRequest: 'patch' })", "SwaggerModule.setup('api', app, doc, { patchDocumentOnRequest: (req, res, document) => document })", "SwaggerModule.setup('api', app, doc, { patchDocumentOnRequest: input() })"],
  ["NEST-HEALTH-006", "import { HealthIndicatorService } from '@nestjs/terminus'; const health = new HealthIndicatorService()", "health.check('db').down({ status: 'slow' })", "health.check('db').down({ message: 'slow' })", "health.check('db').down(input())"],
  ["NEST-THROTTLE-004", nestModule + "import { ThrottlerModule } from '@nestjs/throttler'", inModule("ThrottlerModule.forRootAsync({ imports: [] })"), inModule("ThrottlerModule.forRootAsync({ useFactory: () => [] })"), inModule("ThrottlerModule.forRootAsync(input())")],
  ["NEST-THROTTLE-005", throttle, "@Throttle(3, 60) class C {}", "@Throttle({ default: { limit: 3, ttl: 60 } }) class C {}", "@Throttle(input()) class C {}"],
  ["NEST-THROTTLE-006", throttle, "@Throttle({ default: 3 }) class C {}", "@Throttle({ default: { limit: 3, ttl: 60 } }) class C {}", "@Throttle({ default: input() }) class C {}"],
  ["NEST-WS-004", gateway, "@WebSocketGateway({ port: 3001 }) class G {}", "@WebSocketGateway({ namespace: 'chat' }) class G {}", "@WebSocketGateway(input()) class G {}"],
  ["NEST-WS-005", gateway, "@WebSocketGateway(3001, { port: 3002 }) class G {}", "@WebSocketGateway(3001, { namespace: 'chat' }) class G {}", "@WebSocketGateway(3001, input()) class G {}"],
  ["NEST-WS-006", "import { SubscribeMessage } from '@nestjs/websockets'", "class G { @SubscribeMessage('') on() {} }", "class G { @SubscribeMessage('events') on() {} }", "class G { @SubscribeMessage(input()) on() {} }"],
  ["NEXT-ROUTER-001", "import { useRouter } from 'next/router'; import { useRouter as useAppRouter } from 'next/navigation'", "export default function Page() { useRouter(); return null }", "export default function Page() { useAppRouter(); return null }", "export default function Page() { input().useRouter(); return null }"],
  ["SVELTEKIT-002", "import { error } from '@sveltejs/kit'", "error(200)", "error(404)", "error(input())"],
  ["SVELTEKIT-003", "import { redirect } from '@sveltejs/kit'", "redirect(200, '/a')", "redirect(303, '/a')", "redirect(input(), '/a')"],
  ["SVELTEKIT-013", "import { goto } from '$app/navigation'", "goto('/a', { keepFocus: true })", "goto('/a', { reset: false })", "goto('/a', input())"],
  ["SVELTEKIT-014", "import { goto } from '$app/navigation'", "goto('/a', { replaceState: true })", "goto('/a', { replace: true })", "goto('/a', input())"],
  ["TLR-001", "import { render } from '@testing-library/react'; declare function App(): any", "render()", "render(<App />)", "render(input() ? <App /> : undefined)"],
  ["TLR-002", "import { renderHook } from '@testing-library/react'; declare function useCounter(): number", "renderHook()", "renderHook(() => useCounter())", "renderHook(input() ? () => useCounter() : undefined)"],
  ["TLR-003", "import { configure } from '@testing-library/react'", "configure()", "configure({ reactStrictMode: true })", "configure(input() ? {} : undefined)"],
  ["TLUE-001", "import userEvent from '@testing-library/user-event'; declare const element: Element", "userEvent.click()", "userEvent.click(element)", "userEvent.click(input() ? element : undefined)"],
  ["TLUE-002", "import userEvent from '@testing-library/user-event'; declare const element: Element", "userEvent.type(element)", "userEvent.type(element, 'hello')", "userEvent.type(element, input() ? 'hello' : undefined)"],
  ["TLUE-003", "import userEvent from '@testing-library/user-event'", "userEvent.keyboard()", "userEvent.keyboard('{Enter}')", "userEvent.keyboard(input() ? '{Enter}' : undefined)"],
  ["TLUE-004", "import userEvent from '@testing-library/user-event'; declare const element: Element", "userEvent.pointer()", "userEvent.pointer({ keys: '[MouseLeft]', target: element })", "userEvent.pointer(input() ? {} : undefined)"],
  ["TLUE-005", "import userEvent from '@testing-library/user-event'; declare const element: Element; declare const files: File[]", "userEvent.upload(element)", "userEvent.upload(element, files)", "userEvent.upload(element, input() ? files : undefined)"],
  ["TLUE-006", "import userEvent from '@testing-library/user-event'; declare const element: Element", "userEvent.selectOptions(element)", "userEvent.selectOptions(element, 'value')", "userEvent.selectOptions(element, input() ? 'value' : undefined)"],
  ["TAILWIND-001", "import { compile } from 'tailwindcss'; declare const css: string", "compile()", "compile(css)", "compile(input() ? css : undefined)"],
  ["TAILWIND-002", "import { __unstable__loadDesignSystem } from 'tailwindcss'; declare const css: string", "__unstable__loadDesignSystem()", "__unstable__loadDesignSystem(css)", "__unstable__loadDesignSystem(input() ? css : undefined)"],
  ["TAILWIND-003", "import tailwindcss, { compile } from 'tailwindcss'; declare const css: string", "tailwindcss()", "compile(css)", "input()()"],
  ["COOKIE-PARSER-001", "import { JSONCookies } from 'cookie-parser'; declare const cookies: Record<string, string>", "JSONCookies()", "JSONCookies(cookies)", "JSONCookies(input() ? cookies : undefined)"],
  ["COOKIE-PARSER-002", "import { signedCookies } from 'cookie-parser'; declare const cookies: Record<string, string>; declare const secret: string", "signedCookies()", "signedCookies(cookies, secret)", "signedCookies(input() ? cookies : undefined, secret)"],
  ["EXPRESS-001", "import express from 'express'", "express.static()", "express.static('public')", "express.static(input() ? 'public' : undefined)"],
  ["HONO-002", "import { verify } from 'hono/jwt'; const token = 't'; const secret = 's'", "verify(token, secret)", "verify(token, secret, 'HS256')", "verify(token, secret, input() ? 'HS256' : undefined)"],
  ["HONO-003", "import { validator } from 'hono/validator'", "validator('json')", "validator('json', (value) => value)", "validator('json', input() ? (value) => value : undefined)"],
  ["JWT-001", "import jwt from 'jsonwebtoken'; const payload = {}; const secret = 's'", "jwt.sign(undefined, secret)", "jwt.sign(payload, secret)", "jwt.sign(input() ? payload : undefined, secret)"],
  ["JWT-002", "import jwt from 'jsonwebtoken'; const payload = {}; const secret = 's'", "jwt.sign(payload, undefined)", "jwt.sign(payload, secret)", "jwt.sign(payload, input() ? secret : undefined)"],
  ["JWT-003", "import jwt from 'jsonwebtoken'; const token = 't'; const secret = 's'", "jwt.verify(undefined, secret)", "jwt.verify(token, secret)", "jwt.verify(input() ? token : undefined, secret)"],
  ["JWT-004", "import jwt from 'jsonwebtoken'; const token = 't'; const secret = 's'", "jwt.verify(token, undefined)", "jwt.verify(token, secret)", "jwt.verify(token, input() ? secret : undefined)"],
  ["FASTIFY-001", "import { LogController } from 'fastify'", "LogController({})", "new LogController({})", "input()({})"],
  ["AXIOS-001", "import axios from 'axios'", "axios.AxiosHeaders({})", "new axios.AxiosHeaders({})", "input()({})"],
  ["AXIOS-002", "import axios from 'axios'; const executor = () => {};", "axios.CancelToken(executor)", "new axios.CancelToken(executor)", "input()(executor)"],
  ["DRIZZLE-001", drizzlePg, "pgTable('users')", "pgTable('users', { id: integer() })", "pgTable('users', input() ? columns : undefined)"],
  ["DRIZZLE-002", drizzleMysql, "mysqlTable('users')", "mysqlTable('users', { id: int() })", "mysqlTable('users', input() ? columns : undefined)"],
  ["DRIZZLE-003", drizzleSqlite, "sqliteTable('users')", "sqliteTable('users', { id: integer() })", "sqliteTable('users', input() ? columns : undefined)"],
  ["DRIZZLE-004", drizzleSql, "relations(users)", "relations(users, ({ many }) => ({ posts: many(users) }))", "relations(users, input() ? map : undefined)"],
  ["DRIZZLE-005", drizzleSql, "sql.join('a')", "sql.join([sql`a`, sql`b`], sql`, `)", "sql.join(input() ? [sql`a`] : undefined)"],
  ["IOREDIS-001", ioredisPack, "new Cluster()", "new Cluster([{ host: 'localhost', port: 6379 }])", "new Cluster(input() ? [{ host: 'localhost', port: 6379 }] : undefined)"],
  ["IOREDIS-002", ioredisPack, "redis.call()", "redis.call('get', 'key')", "redis.call(input() ? 'get' : undefined, 'key')"],
  ["IOREDIS-003", ioredisPack, "redis.defineCommand('myget')", "redis.defineCommand('myget', { numberOfKeys: 1, lua: 'return 1' })", "redis.defineCommand('myget', input() ? { lua: 'return 1' } : undefined)"],
  ["PG-001", pgPack, "client.query()", "client.query('SELECT 1')", "client.query(input() ? 'SELECT 1' : undefined)"],
  ["PG-002", pgPack, "pool.query()", "pool.query('SELECT 1')", "pool.query(input() ? 'SELECT 1' : undefined)"],
  ["RHF-001", rhfPack, "const view = <Controller name='x' />", "const view = <Controller name='x' render={({ field }) => <input {...field} />} />", "const view = <Controller name='x' {...input()} />"],
  ["RHF-002", rhfPack, "useController()", "useController({ name: 'x' })", "useController(input())"],
  ["RHF-003", rhfPack, "useFieldArray()", "useFieldArray({ name: 'items' })", "useFieldArray(input())"],
  ["PRISMA-001", prismaPack, "prisma.$transaction()", "prisma.$transaction([])", "prisma.$transaction(input() ? [] : undefined)"],
  ["PRISMA-002", prismaPack, "prisma.$queryRaw()", "prisma.$queryRaw`SELECT 1`", "prisma.$queryRaw(input() ? Prisma.sql`SELECT 1` : undefined)"],
  ["PRISMA-003", prismaPack, "prisma.$executeRaw()", "prisma.$executeRaw`UPDATE t SET a = 1`", "prisma.$executeRaw(input() ? Prisma.sql`UPDATE t SET a = 1` : undefined)"],
  ["PRISMA-004", prismaPack, "prisma.$queryRawUnsafe()", "prisma.$queryRawUnsafe('SELECT 1')", "prisma.$queryRawUnsafe(input() ? 'SELECT 1' : undefined)"],
  ["PRISMA-005", prismaPack, "prisma.$executeRawUnsafe()", "prisma.$executeRawUnsafe('UPDATE t SET a = 1')", "prisma.$executeRawUnsafe(input() ? 'UPDATE t SET a = 1' : undefined)"],
];

function selectorExamples(packs) {
  const active = new Map();
  for (const { selectors = [] } of packs) {
    for (const selector of selectors) {
      const contract = selector.argumentContract?.rule;
      if (contract) active.set(contract.id, { rule: contract });
      const unit = selector.project?.unitRule;
      if (unit) active.set(unit.id, { rule: unit });
      for (const { rule } of selector.checks ?? []) {
        active.set(rule.id, { rule });
      }
      if (selector.prohibit) {
        active.set(selector.prohibit.id, {
          rule: selector.prohibit,
          prohibit: true,
        });
      }
    }
  }
  return cases.flatMap(([id, setup, ...sources]) => {
    const selected = active.get(id);
    if (!selected) return [];
    const examples = sources.map((source, index) => ({
      file:
        locations[id]?.(index) ?? `selector-${id.toLowerCase()}-${index}.tsx`,
      source: setup + "; declare function input(): any;\n" + source,
    }));
    return [{ ...selected, examples }];
  });
}
module.exports = selectorExamples;
