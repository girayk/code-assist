import ts from "typescript";
import { Language, relative, unbox } from "./language";
import { Selector } from "./pack";
import { Facts } from "./model";
import { REQUIRED, callOrigin, receiver } from "./sites-receiver";

type Target = NonNullable<Selector["targets"]>[number];
type Site = {
  node: ts.Node;
  target?: Target;
  facts: Facts;
  member?: string;
  steps?: readonly string[];
  callbackMethod?: string;
  callbackParam?: number;
  callbackArity?: number;
};
type Sites = Map<string, Site[]>;
const slot = (
  kind: Selector["kind"] | "instance-chain" | "instance-callback",
  origin: string,
) => kind + "\0" + origin;
function target(n: ts.Node): Target | undefined {
  if (ts.isClassDeclaration(n)) return "class";
  if (ts.isMethodDeclaration(n)) return "method";
  if (ts.isParameter(n)) return "parameter";
  if (ts.isPropertyDeclaration(n)) return "property";
  if (ts.isGetAccessorDeclaration(n) || ts.isSetAccessorDeclaration(n))
    return "accessor";
}
function callFacts(args: readonly ts.Expression[]): Facts {
  return {
    arity: args.length,
    argumentKinds: args.slice(0, 20).map((e) => ts.SyntaxKind[unbox(e).kind]),
  };
}
function sitesOf(
  sites: Sites,
  kind: Parameters<typeof slot>[0],
  origin: string,
) {
  const [from, name] = origin.split("#");
  const members = name?.replace(/^default(\.|$)/, "");
  return [
    ...(sites.get(slot(kind, origin)) ?? []),
    ...(name === undefined
      ? []
      : (sites.get(
          slot(kind, from + "#" + REQUIRED + (members ? "." + members : "")),
        ) ?? [])),
  ];
}
export function prologue(statements: readonly ts.Statement[]) {
  const result: ts.StringLiteral[] = [];
  for (const st of statements) {
    if (!ts.isExpressionStatement(st) || !ts.isStringLiteral(st.expression))
      break;
    if (!st.expression.getText().includes("\\")) result.push(st.expression);
  }
  return result;
}
export function collectSites(
  lang: Language,
  kinds?: ReadonlySet<Selector["kind"]>,
) {
  const want = (kind: Selector["kind"]) => !kinds || kinds.has(kind);
  const wantDirective = want("directive");
  const wantImplements = want("implements");
  const wantDecorator = want("decorator");
  const wantCall = want("call");
  const wantInstance = want("instance");
  const wantNew = want("new");
  const wantMember = want("member");
  const wantReference = want("reference");
  const wantJsx = want("jsx");
  const wantImport = want("import");
  const sites: Sites = new Map();
  const files: string[] = [];
  function add(
    kind: Selector["kind"] | "instance-chain" | "instance-callback",
    origin: string | undefined,
    node: ts.Node,
    facts: Facts,
    domain?: Target,
    member?: string,
    steps?: readonly string[],
    callbackMethod?: string,
    callbackParam?: number,
    callbackArity?: number,
  ) {
    if (!origin) return;
    const key = slot(kind, origin);
    let list = sites.get(key);
    if (!list) sites.set(key, (list = []));
    list.push({
      node,
      target: domain,
      member,
      facts,
      ...(steps ? { steps } : {}),
      ...(callbackMethod !== undefined ? { callbackMethod } : {}),
      ...(callbackParam !== undefined ? { callbackParam } : {}),
      ...(callbackArity !== undefined ? { callbackArity } : {}),
    });
  }
  for (const sf of lang.sources) {
    if (wantImport) {
      for (const st of sf.statements) {
        if (
          (ts.isImportDeclaration(st) || ts.isExportDeclaration(st)) &&
          st.moduleSpecifier &&
          ts.isStringLiteral(st.moduleSpecifier)
        ) {
          add("import", st.moduleSpecifier.text + "#*", st, {
            specifier: st.moduleSpecifier.text,
          });
        }
      }
    }
    lang.syntax(sf).sites.forEach((n) => {
      lang.tick();
      if (wantImport && ts.isCallExpression(n) && n.arguments.length >= 1) {
        const arg0 = unbox(n.arguments[0]);
        if (
          ts.isStringLiteralLike(arg0) &&
          (n.expression.kind === ts.SyntaxKind.ImportKeyword ||
            (ts.isIdentifier(n.expression) &&
              n.expression.text === "require" &&
              !lang.declaration(n.expression)))
        ) {
          add("import", arg0.text + "#*", n, { specifier: arg0.text });
        }
      }
      if (
        wantDirective &&
        (ts.isSourceFile(n) ||
          (ts.isBlock(n) &&
            ts.isFunctionLike(n.parent) &&
            "body" in n.parent &&
            n.parent.body === n))
      ) {
        const module = ts.isSourceFile(n);
        for (const item of prologue(n.statements))
          add(
            "directive",
            item.text,
            item,
            {
              async:
                !module &&
                ts.canHaveModifiers(n.parent) &&
                !!ts
                  .getModifiers(n.parent)
                  ?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword),
            },
            module ? "module" : "function",
          );
      }
      if (wantImplements && ts.isClassDeclaration(n)) {
        for (const clause of n.heritageClauses ?? []) {
          if (clause.token !== ts.SyntaxKind.ImplementsKeyword) continue;
          for (const type of clause.types) {
            const origin = lang.origin(type.expression, true);
            if (!origin) continue;
            for (const method of n.members) {
              lang.tick();
              if (
                ts.isMethodDeclaration(method) &&
                ts.isIdentifier(method.name) &&
                method.body &&
                !method.modifiers?.some(
                  (m) => m.kind === ts.SyntaxKind.StaticKeyword,
                )
              ) {
                add(
                  "implements",
                  origin,
                  method,
                  {
                    via: "interface",
                    className: n.name?.text ?? "",
                    async: !!method.modifiers?.some(
                      (m) => m.kind === ts.SyntaxKind.AsyncKeyword,
                    ),
                    arity: method.parameters.length,
                  },
                  undefined,
                  method.name.text,
                );
              }
            }
          }
        }
      }
      if (wantDecorator && ts.isDecorator(n)) {
        const expr = n.expression,
          call = ts.isCallExpression(expr) ? expr : undefined;
        const t = target(n.parent);
        const facts = callFacts(call?.arguments ?? []);
        if (ts.isParameter(n.parent))
          facts.index = n.parent.parent.parameters.indexOf(n.parent);
        add("decorator", lang.origin(call?.expression ?? expr), n, facts, t);
      }
      if (
        (wantCall || wantInstance) &&
        ts.isCallExpression(n) &&
        !ts.isDecorator(n.parent)
      ) {
        const e = unbox(n.expression);
        const origin = wantCall ? callOrigin(lang, e) : undefined;
        if (ts.isPropertyAccessExpression(e)) {
          if (wantInstance) {
            const r = receiver(lang, e.expression);
            if (r?.origin) {
              const instFacts = {
                ...callFacts(n.arguments),
                via: r.via,
                ...(r.doubt ? { doubt: r.doubt } : {}),
              };
              const memberName = r.path?.length
                ? [...r.path, e.name.text].join(".")
                : e.name.text;
              if (r.via === "callback") {
                add(
                  "instance-callback",
                  r.base ?? r.origin,
                  n,
                  instFacts,
                  undefined,
                  memberName,
                  r.steps,
                  r.callbackMethod,
                  r.callbackParam,
                  r.callbackArity,
                );
              } else {
                add(
                  "instance",
                  r.origin,
                  n,
                  instFacts,
                  undefined,
                  memberName,
                  r.steps,
                );
                if (r.base && r.steps?.length)
                  add(
                    "instance-chain",
                    r.base,
                    n,
                    instFacts,
                    undefined,
                    memberName,
                    r.steps,
                  );
              }
            }
          }
        }
        if (origin) add("call", origin, n, callFacts(n.arguments));
      }
      if (wantNew && ts.isNewExpression(n))
        add("new", callOrigin(lang, n.expression), n, callFacts(n.arguments ?? []));
      if (
        wantMember &&
        ts.isPropertyAccessExpression(n) &&
        !ts.isCallExpression(n.parent)
      ) {
        const r = receiver(lang, n.expression);
        if (r?.origin)
          add("member", r.origin + "." + n.name.text, n, { via: r.via });
      }
      if (wantReference && ts.isPropertyAssignment(n)) {
        const init = unbox(n.initializer);
        if (ts.isIdentifier(init) || ts.isPropertyAccessExpression(init))
          add("reference", lang.origin(init), n, {
            field: ts.isIdentifier(n.name) ? n.name.text : "",
          });
      }
      if (
        wantJsx &&
        (ts.isJsxSelfClosingElement(n) || ts.isJsxOpeningElement(n))
      ) {
        const name = n.tagName;
        if (ts.isIdentifier(name) && /^[a-z]/.test(name.text)) return;
        if (ts.isIdentifier(name) || ts.isPropertyAccessExpression(name)) {
          const props = n.attributes.properties;
          add("jsx", lang.origin(name), n, {
            props: props.filter(ts.isJsxAttribute).map((x) => x.name.getText()),
            spreads: props.filter(ts.isJsxSpreadAttribute).length,
          });
        }
      }
    });
    files.push(relative(sf));
  }
  return { sites, files };
}

export { type Site, type Sites, sitesOf };
