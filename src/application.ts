import ts from "typescript";
import { Context } from "./model";
import { receiverCalls } from "./receivers";
import { evaluateCandidates } from "./coverage";
import { Pack, Selector } from "./pack";
import {
  Language,
  Fields,
  Value,
  functionValue,
  Choice,
  Failure,
  identity,
  place,
  relative,
  unbox,
} from "./language";
type Scope = NonNullable<Pack["scope"]>;
type Class = ts.ClassDeclaration;
type HandlerChecks = NonNullable<Scope["handlerChecks"]>;
const origin = (s: { name: string; from: string }) => s.from + "#" + s.name;

// The exported class behind a module reference or a call to its factory.
export function moduleOrigin(lang: Language, node: ts.Expression) {
  let e = unbox(node);
  if (ts.isAwaitExpression(e)) e = unbox(e.expression);
  if (ts.isCallExpression(e)) e = unbox(e.expression);
  while (ts.isPropertyAccessExpression(e) && !lang.origin(e))
    e = unbox(e.expression);
  return lang.origin(e);
}
// "**/*.service{.ts,.js}" lets a dependency load the file on its own.
// shortcut: "*" and "other/*" are taken for texts or other folders. Compare
// whole paths when a package loads the project like this.
function loads(pattern: string, file: string) {
  // "(?" only starts a group of a regular expression.
  if (!pattern.includes("*") || pattern.includes("(?")) return false;
  const last = pattern.slice(pattern.lastIndexOf("/") + 1);
  if (last === "*") {
    const folder = (path: string) => path.split("/").at(-2);
    return !!folder(pattern) && folder(pattern) === folder(file);
  }
  if (last.length > 128 || last.split("*").length > 6 || /[@!+*?]\(/.test(last))
    return !/\s/.test(last);
  const group = (text: string) =>
    text.replace(
      /\\\{([^{}]*)\\\}/g,
      (_, items: string) => "(?:" + items.replaceAll(",", "|") + ")",
    );
  try {
    const name = new RegExp(
      "^" +
        group(group(last.replace(/[.+^$()|\\{}]/g, "\\$&")))
          .replace(/\?(?!:)/g, ".")
          .replace(/\*+/g, ".*") +
        "$",
    );
    const source = file.slice(file.lastIndexOf("/") + 1);
    return [source, source.replace(/ts(x?)$/, "js$1")].some((x) =>
      name.test(x),
    );
  } catch {
    return true;
  }
}
type Loaded = { files: Set<ts.SourceFile>; objects: Set<ts.Symbol> };
// The project files that run together with this one, and the modules that they
// load as one object. Undefined if an import can load any file.
export function loadedFiles(
  lang: Language,
  from: ts.SourceFile,
  dependency: (spec: string) => boolean,
): Loaded | undefined {
  const files = new Set([from]);
  const objects = new Set<ts.Symbol>();
  const follow = (spec: ts.Expression | undefined, object: boolean) => {
    if (!spec || !ts.isStringLiteralLike(spec)) return false;
    const module = lang.checker.getSymbolAtLocation(spec);
    if (!module) return spec.text.endsWith(".json") || dependency(spec.text);
    for (const d of module.declarations ?? [])
      if (ts.isSourceFile(d)) files.add(d);
    if (object) objects.add(module);
    return true;
  };
  for (const sf of files) {
    // This file belongs to another package of the repository.
    if (!lang.local(sf)) return;
    for (const s of sf.statements) {
      if (
        (ts.isImportDeclaration(s) && s.importClause?.isTypeOnly) ||
        (ts.isExportDeclaration(s) && s.isTypeOnly)
      )
        continue;
      const clause = ts.isImportDeclaration(s)
        ? s.importClause?.namedBindings
        : ts.isExportDeclaration(s)
          ? s.exportClause
          : undefined;
      if (
        (ts.isImportDeclaration(s) ||
          (ts.isExportDeclaration(s) && s.moduleSpecifier)) &&
        !follow(
          s.moduleSpecifier,
          !!clause &&
            (ts.isNamespaceImport(clause) || ts.isNamespaceExport(clause)),
        )
      )
        return;
      if (
        ts.isImportEqualsDeclaration(s) &&
        ts.isExternalModuleReference(s.moduleReference) &&
        !follow(s.moduleReference.expression, true)
      )
        return;
    }
    for (const n of lang.syntax(sf).sites) {
      lang.tick();
      if (
        ts.isCallExpression(n) &&
        (n.expression.kind === ts.SyntaxKind.ImportKeyword ||
          (ts.isIdentifier(n.expression) && n.expression.text === "require")) &&
        !follow(n.arguments[0], true)
      )
        return;
    }
  }
  return { files, objects };
}
// Whether any of these files can give the class to other code. Types, imports
// and the metadata of the framework only name it.
export function passesOn(
  lang: Language,
  { files, objects }: Loaded,
  target: Class,
  framework: (origin: string) => boolean,
) {
  const name = target.name?.text;
  if (!name) return true;
  const names = (n: ts.Identifier): boolean => {
    const { parent } = n;
    if (ts.isImportSpecifier(parent) || ts.isExportSpecifier(parent))
      return !parent.propertyName;
    if (
      parent === target ||
      ts.isImportClause(parent) ||
      (ts.findAncestor(n, ts.isTypeNode)?.kind !==
        ts.SyntaxKind.ExpressionWithTypeArguments &&
        ts.isPartOfTypeNode(n))
    )
      return true;
    if (
      ts.isPropertyAccessExpression(parent) &&
      parent.expression === n &&
      parent.name.text === "name"
    )
      return !target.members.some((m) => m.name?.getText() === "name");
    let x: ts.Node = n;
    for (; ; x = x.parent) {
      const up: ts.Node = x.parent;
      if (ts.isCallExpression(up)) {
        const origin = up.expression !== x && lang.origin(up.expression);
        if (!origin || !framework(origin)) return false;
        if (ts.isDecorator(up.parent)) return true;
      } else if (
        !ts.isObjectLiteralExpression(up) &&
        !ts.isArrayLiteralExpression(up) &&
        !ts.isPropertyAssignment(up) &&
        !ts.isShorthandPropertyAssignment(up) &&
        !ts.isParenthesizedExpression(up) &&
        !ts.isArrowFunction(up)
      )
        return false;
    }
  };
  const visit = (n: ts.Node): boolean => {
    lang.tick();
    return ts.isIdentifier(n)
      ? n.text === name && lang.declaration(n) === target && !names(n)
      : !!ts.forEachChild(n, visit);
  };
  for (const module of objects)
    for (const x of lang.checker.getExportsOfModule(module)) {
      const symbol =
        x.flags & ts.SymbolFlags.Alias ? lang.checker.getAliasedSymbol(x) : x;
      if (symbol.declarations?.includes(target)) return true;
    }
  for (const sf of files) {
    lang.tick();
    for (const [, , pattern] of sf.text.matchAll(
      /(["'`])([^"'`\n]*\*[^"'`\n]*)\1/g,
    ))
      if (loads(pattern, relative(target))) return true;
    // A default import can have any name.
    for (const s of sf.statements)
      if (
        ts.isImportDeclaration(s) &&
        s.importClause?.name &&
        s.importClause.name.text !== name &&
        lang.declaration(s.importClause.name) === target
      )
        return true;
    if (sf.text.includes(name) && visit(sf)) return true;
  }
  return false;
}
// A dependency can only provide a project class that its inputs reach.
// Code that cannot be followed may reach anything.
// shortcut: a dependency that loads a whole folder from a plain path is not
// seen. Read such paths when a package does this.
export function reaches(
  lang: Language,
  from: ts.Expression,
  target: Class,
  dependency: (spec: string) => boolean,
) {
  const seen = new Set<ts.Node>([from]);
  function visit(n: ts.Node): boolean {
    lang.tick();
    if (ts.isTypeNode(n) && !ts.isExpressionWithTypeArguments(n)) return false;
    if (
      n === target ||
      ((ts.isStringLiteralLike(n) || ts.isTemplateTail(n)) &&
        loads(n.text, relative(target))) ||
      n.kind === ts.SyntaxKind.ImportKeyword ||
      (ts.isExportDeclaration(n) && n.moduleSpecifier)
    )
      return true;
    if (!ts.isIdentifier(n)) return !!ts.forEachChild(n, visit);
    const symbol = lang.valueSymbol(n);
    // `export default …` is no value declaration.
    const [assigned] =
      (symbol &&
        symbol.flags & ts.SymbolFlags.Alias &&
        lang.checker.getAliasedSymbol(symbol).declarations) ||
      [];
    const d =
      lang.declaration(n) ??
      (assigned && ts.isExportAssignment(assigned) ? assigned : undefined);
    if (d) {
      // The caller of a function that is not followed can pass anything.
      const given =
        ts.isParameter(d) && !ts.findAncestor(d, (x) => seen.has(x));
      seen.add(d);
      return given || !!lang.modified(d);
    }
    let link: ts.Node | undefined = symbol?.declarations?.[0];
    while (link && !ts.isImportDeclaration(link)) link = link.parent;
    return link
      ? !link.importClause?.isTypeOnly &&
          !dependency((link.moduleSpecifier as ts.StringLiteral).text)
      : n.text === "require";
  }
  for (const n of seen) if (visit(n)) return true;
  return false;
}
export function declaredLifetime(
  lang: Language,
  owner: Class | undefined,
  access: NonNullable<Scope["access"]>,
) {
  const decorator = owner && lang.decorator(owner, access.decorator);
  const arg = decorator?.arguments[0] && unbox(decorator.arguments[0]);
  let member: string | undefined;
  if (
    owner &&
    !owner.heritageClauses?.some(
      (h) => h.token === ts.SyntaxKind.ExtendsKeyword,
    ) &&
    (ts.getDecorators(owner)?.length ?? 0) <= 1
  ) {
    if (!arg && decorator) member = "";
    if (arg && ts.isObjectLiteralExpression(arg)) {
      member = "";
      for (const item of arg.properties) {
        if (
          ts.isSpreadAssignment(item) ||
          ts.isComputedPropertyName(item.name)
        ) {
          member = undefined;
          continue;
        }
        if (
          !(ts.isIdentifier(item.name) || ts.isStringLiteralLike(item.name)) ||
          item.name.text !== access.field
        )
          continue;
        const expr = ts.isPropertyAssignment(item) && unbox(item.initializer);
        member =
          expr &&
          ts.isPropertyAccessExpression(expr) &&
          lang.origin(expr.expression) === origin(access.enum)
            ? expr.name.text
            : undefined;
      }
    }
  }
  return member;
}
// Require an unmodified receiver and a token in this entry's graph.
export function checkAccess(
  c: Context,
  lang: Language,
  entries: ts.CallExpression[],
  access: NonNullable<Scope["access"]>,
  open: boolean,
  find: (key: string) => Class | undefined,
  staticKeys?: Set<string>,
  callbacks?: readonly string[],
) {
  for (const boot of entries) {
    const gap = () =>
      c.gap(
        "Unresolved receiver flow",
        place(boot),
        access.forbidden.map((x) => x.rule.id),
      );
    const planned = receiverCalls(lang, boot, gap, "awaited", callbacks)
      .filter((item) => item.method === access.method)
      .flatMap((item, invocation) => {
        const key = identity(item.arg);
        if (key && staticKeys?.has(key)) return [];
        return access.forbidden.map((check, index) => {
          const candidate = JSON.stringify([
            "access",
            place(boot).file,
            boot.getStart(),
            item.call.getStart(),
            invocation,
            index,
          ]);
          c.plan.expect(candidate, [check.rule]);
          return { ...item, key, check, candidate };
        });
      });
    evaluateCandidates(
      planned.map(
        ({ call, name, arg: token, chain, key, check, candidate }) =>
          () => {
            const scoped = c.candidate(candidate);
            const owner = !open && key ? find(key) : undefined;
            const member = declaredLifetime(lang, owner, access);
            const at = place(call);
            if (member === undefined)
              scoped.gap("Unresolved lookup lifetime", at, [check.rule.id]);
            scoped.check(
              check.rule,
              JSON.stringify([at.file, name, key]),
              at,
              member === undefined ? false : check.member === member,
              access.method + " cannot resolve " + check.member,
              owner ? [place(owner), ...chain] : chain,
            );
          },
      ),
    );
  }
}

// A test runner can replace an imported module by its specifier.
function replacesModule(lang: Language, sf: ts.SourceFile) {
  const imported = new Set(
    sf.statements.flatMap((st) =>
      ts.isImportDeclaration(st) && ts.isStringLiteralLike(st.moduleSpecifier)
        ? [st.moduleSpecifier.text]
        : [],
    ),
  );
  function visit(n: ts.Node): boolean {
    lang.tick();
    if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression)) {
      const arg = n.arguments[0] && unbox(n.arguments[0]);
      if (
        arg &&
        (ts.isStringLiteralLike(arg)
          ? arg.text.startsWith(".") || imported.has(arg.text)
          : ts.isCallExpression(arg) &&
            arg.expression.kind === ts.SyntaxKind.ImportKeyword)
      )
        return true;
    }
    return !!ts.forEachChild(n, visit);
  }
  return visit(sf);
}
export function checkCompiled(
  ctx: Context,
  lang: Language,
  entry: ts.CallExpression,
  s: NonNullable<Selector["compiled"]>,
  retainFactoryScope: boolean,
) {
  let end: ts.Node = entry;
  while (
    ts.isPropertyAccessExpression(end.parent) &&
    end.parent.expression === end &&
    ts.isCallExpression(end.parent.parent)
  )
    end = end.parent.parent;
  const dest = ts.isAwaitExpression(end.parent) ? end.parent.parent : undefined;
  const group =
    dest && ts.isVariableDeclaration(dest) && ts.isIdentifier(dest.name)
      ? dest.name.text
      : undefined;
  const c = ctx.partition(relative(entry), undefined, group);
  const gap = () =>
    c.gap("Unresolved compiled context", place(entry), [s.rule.id]);
  const data = entry.arguments[0] && lang.value(entry.arguments[0]);
  if (
    !(data instanceof Fields) ||
    data.opaque ||
    replacesModule(lang, entry.getSourceFile())
  )
    return gap();
  const owners = new Map<string, Class>();
  const seen = new Set<Class>();
  function concrete(item: Value): item is Class {
    return (
      !!item &&
      typeof item === "object" &&
      "kind" in item &&
      ts.isClassDeclaration(item) &&
      !!item.name &&
      !lang.modified(item)
    );
  }
  // A compiled container sees imports even for non-strict lookups. Refuse
  // ambiguous tokens, opaque registries and inherited module metadata.
  function collect(meta: Fields, depth: number): boolean {
    if (depth > 32 || meta.opaque) return false;
    const imports = meta.read(s.imports),
      members = meta.read(s.members);
    if (imports !== undefined) {
      if (!Array.isArray(imports)) return false;
      for (const mod of imports) {
        lang.tick();
        if (
          !concrete(mod) ||
          mod.heritageClauses?.length ||
          ts.getDecorators(mod)?.length !== 1
        )
          return false;
        if (seen.has(mod)) continue;
        seen.add(mod);
        const arg = lang.decorator(mod, s.module)?.arguments[0];
        const sub = arg && lang.value(arg);
        if (!(sub instanceof Fields) || !collect(sub, depth + 1)) return false;
      }
    }
    if (members === undefined) return true;
    if (!Array.isArray(members)) return false;
    for (const item of members) {
      lang.tick();
      if (!concrete(item)) return false;
      const key = identity(item)!;
      if (owners.has(key)) return false;
      owners.set(key, item);
    }
    return true;
  }
  if (!collect(data, 0)) return gap();
  // Only the last replacement per token is applied to the original owner.
  const originals = retainFactoryScope ? new Map(owners) : undefined;
  const staticKeys = new Set<string>();
  let cur = entry;
  function step(call: ts.CallExpression) {
    lang.tick();
    const prop = call.parent;
    if (
      !ts.isPropertyAccessExpression(prop) ||
      !ts.isCallExpression(prop.parent) ||
      prop.parent.expression !== prop ||
      ts.isOptionalChain(prop.parent)
    )
      return;
    return { name: prop.name.text, call: prop.parent };
  }
  for (;;) {
    const op = step(cur);
    if (!op) return gap();
    if (op.name === s.finish && op.call.arguments.length === 0) {
      checkAccess(
        c,
        lang,
        [op.call],
        {
          method: s.method,
          field: s.field,
          enum: s.enum,
          decorator: s.decorator,
          forbidden: [
            { member: s.forbidden[0], rule: s.rule },
            ...s.forbidden.slice(1).map((member) => ({ member, rule: s.rule })),
          ],
        },
        false,
        (key) => owners.get(key),
        staticKeys,
        s.callbacks,
      );
      return;
    }
    if (op.name !== s.override || op.call.arguments.length !== 1) return gap();
    const target = lang.value(op.call.arguments[0]);
    const key = identity(target);
    const replace = step(op.call);
    if (
      !key ||
      target instanceof Choice ||
      !replace ||
      replace.call.arguments.length !== 1 ||
      ts.isSpreadElement(replace.call.arguments[0])
    )
      return gap();
    const arg = replace.call.arguments[0];
    if (replace.name === s.value) {
      if (owners.has(key)) staticKeys.add(key);
    } else if (replace.name === s.replacement) {
      const cls = lang.value(arg);
      if (!concrete(cls)) return gap();
      if (owners.has(key)) {
        owners.set(key, cls);
        staticKeys.delete(key);
        if (!ts.getDecorators(cls)?.length && !cls.heritageClauses?.length)
          staticKeys.add(key);
      }
    } else if (replace.name === s.factory) {
      const opts = lang.value(arg);
      if (
        !(opts instanceof Fields) ||
        opts.opaque ||
        [...opts.keys()].some((k) => k !== s.callback)
      )
        return gap();
      const cb = functionValue(opts.read(s.callback));
      if (
        !cb ||
        typeof cb !== "object" ||
        !("kind" in cb) ||
        !(
          ts.isArrowFunction(cb) ||
          ts.isFunctionExpression(cb) ||
          ts.isFunctionDeclaration(cb) ||
          ts.isMethodDeclaration(cb)
        )
      )
        return gap();
      const original = originals?.get(key);
      if (original) {
        owners.set(key, original);
        staticKeys.delete(key);
      } else if (owners.has(key)) staticKeys.add(key);
    } else return gap();
    cur = replace.call;
  }
}
function middleware(
  c: Context,
  lang: Language,
  cls: Class,
  method: ts.MethodDeclaration,
  s: HandlerChecks["builder"],
  group: string,
) {
  const param = method.parameters[0];
  if (
    !param?.type ||
    !ts.isTypeReferenceNode(param.type) ||
    lang.origin(param.type.typeName, true) !== origin(s.receiver) ||
    lang.modified(param)
  )
    return;
  const inputs: {
    arg: ts.Expression;
    call: ts.CallExpression;
    index: number;
  }[] = [];
  for (const st of method.body?.statements ?? []) {
    if (!ts.isExpressionStatement(st)) break;
    const call = st.expression;
    if (
      !ts.isCallExpression(call) ||
      !ts.isPropertyAccessExpression(call.expression) ||
      call.expression.name.text !== s.finish
    )
      continue;
    const input = call.expression.expression;
    if (
      !ts.isCallExpression(input) ||
      !ts.isPropertyAccessExpression(input.expression) ||
      input.expression.name.text !== s.apply ||
      lang.declaration(input.expression.expression) !== param
    )
      continue;
    for (const [index, arg] of input.arguments.entries())
      inputs.push({ arg, call: input, index });
  }
  const planned = inputs.flatMap(({ arg, call, index }) => {
    const result = lang.value(arg);
    const values = Array.isArray(result) ? result : [result];
    return values.map((item, itemIndex) => {
      const candidate = JSON.stringify([
        "middleware",
        group,
        relative(cls),
        cls.getStart(),
        method.getStart(),
        call.getStart(),
        index,
        itemIndex,
      ]);
      c.plan.expect(candidate, [s.rule]);
      return { arg, item, candidate };
    });
  });
  const candidates = planned.map(({ arg, item, candidate }) => () => {
    const scoped = c.candidate(candidate);
    lang.tick();
    const at = place(arg);
    const unknown = item instanceof Failure || ts.isSpreadElement(arg);
    if (unknown) scoped.gap("Unresolved builder input", at, [s.rule.id]);
    const invalid =
      !!item &&
      !unknown &&
      (typeof item !== "object" ||
        item instanceof Fields ||
        Array.isArray(item));
    scoped.check(
      s.rule,
      identity(cls)!,
      at,
      invalid,
      "Non-callable " + s.apply + " input",
    );
  });
  evaluateCandidates(candidates);
}
export function checkHandlers(
  c: Context,
  lang: Language,
  u: { node: Class | ts.CallExpression; handlers: Class[]; group: string },
  application: string,
  s: HandlerChecks,
  routes: NonNullable<Scope["routes"]>,
  hierarchy: (cls: Class) => { chain: Class[]; complete: boolean },
  methods: (cls: Class) => Iterable<ts.MethodDeclaration>,
) {
  const scope = JSON.stringify([application, u.group]);
  if (ts.isClassDeclaration(u.node))
    for (const method of methods(u.node)) {
      if (ts.isIdentifier(method.name) && method.name.text === s.builder.method)
        middleware(c, lang, u.node, method, s.builder, scope);
    }
  const planned = [...new Set(u.handlers)].map((owner) => {
    const requiredCandidate = JSON.stringify([
      "handler-required",
      scope,
      relative(owner),
      owner.getStart(),
    ]);
    c.plan.expect(requiredCandidate, [s.required]);
    return { owner, requiredCandidate };
  });
  evaluateCandidates(
    planned.map(({ owner, requiredCandidate }) => () => {
      lang.tick();
      const { chain, complete } = hierarchy(owner);
      const marker = chain
        .map((cls) => lang.decorator(cls, routes.owner))
        .find(Boolean);
      const unsure =
        !complete ||
        chain.some(
          (cls) => ts.getDecorators(cls)?.length || lang.modified(cls),
        );
      const subject = JSON.stringify([u.group, identity(owner)]);
      const scoped = c.candidate(requiredCandidate);
      if (!marker && unsure)
        scoped.gap("Unresolved handler metadata", place(owner), [
          s.required.id,
          s.hostRule.id,
        ]);
      scoped.check(
        s.required,
        subject,
        place(owner),
        !marker && !unsure,
        "Missing " + routes.owner.name + " metadata",
        [place(u.node)],
      );
      const arg = marker?.arguments[0];
      if (
        !arg ||
        ![...methods(owner)].some((m) =>
          routes.methods.some((x) => lang.decorator(m, x)),
        )
      )
        return;
      const settings = lang.value(arg);
      const list =
        settings instanceof Fields
          ? settings.read(s.hostField)
          : settings instanceof Failure
            ? settings
            : undefined;
      if (list instanceof Failure) {
        const candidate = JSON.stringify([
          "handler-host-unknown",
          scope,
          relative(owner),
          owner.getStart(),
        ]);
        c.plan.expect(candidate, [s.hostRule]);
        const host = c.candidate(candidate);
        host.gap("Unresolved handler settings", place(arg), [s.hostRule.id]);
        host.check(
          s.hostRule,
          subject,
          place(arg),
          false,
          "Invalid " + s.hostField + " entry",
        );
      }
      if (!Array.isArray(list)) return;
      const hostCandidates = list.map((_, i) => {
        const candidate = JSON.stringify([
          "handler-host",
          scope,
          relative(owner),
          owner.getStart(),
          i,
        ]);
        c.plan.expect(candidate, [s.hostRule]);
        return { candidate, i };
      });
      evaluateCandidates(
        hostCandidates.map(({ candidate, i }) => () => {
          const host = c.candidate(candidate);
          const val = list[i];
          lang.tick();
          const at = place(lang.sites.get(list)?.[i] ?? arg);
          if (val instanceof Failure)
            host.gap("Unresolved host entry", at, [s.hostRule.id]);
          host.check(
            s.hostRule,
            subject,
            at,
            !(val instanceof Failure) && typeof val !== "string",
            "Invalid " + s.hostField + " entry",
          );
        }),
      );
    }),
    "controllers",
  );
}
