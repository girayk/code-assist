import ts from "typescript";
import { Context } from "../model";
import { receiverCalls } from "../receivers";
import { evaluateCandidates } from "../coverage";
import { Pack } from "../pack";
import { Language, identity, place, unbox } from "../language";

type Scope = NonNullable<Pack["scope"]>;
type Class = ts.ClassDeclaration;
const origin = (s: { name: string; from: string }) => s.from + "#" + s.name;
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

export { type Scope, type Class, origin };
