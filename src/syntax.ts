import ts from "typescript";

// A single source-order pass records syntax only. Resolution must wait until
// mutations from all reachable files have been collected.
export class SourceIndex {
  readonly functions: (
    | ts.FunctionDeclaration
    | ts.MethodDeclaration
    | ts.ArrowFunction
    | ts.FunctionExpression
  )[] = [];
  readonly sites: ts.Node[] = [];
  readonly scopes: (ts.ClassDeclaration | ts.CallExpression)[] = [];
  readonly bodies: ts.Block[] = [];
  readonly directCalls: ts.CallExpression[] = [];

  add(n: ts.Node) {
    // One comparison of the kind per node: most nodes are not recorded.
    switch (n.kind) {
      case ts.SyntaxKind.FunctionDeclaration:
      case ts.SyntaxKind.MethodDeclaration:
      case ts.SyntaxKind.ArrowFunction:
      case ts.SyntaxKind.FunctionExpression: {
        const fn = n as SourceIndex["functions"][number];
        if (fn.body) this.functions.push(fn);
        return;
      }
      case ts.SyntaxKind.ClassDeclaration:
        this.scopes.push(n as ts.ClassDeclaration);
        if ((n as ts.ClassDeclaration).heritageClauses) this.sites.push(n);
        return;
      case ts.SyntaxKind.CallExpression: {
        const call = n as ts.CallExpression;
        if (ts.isIdentifier(call.expression)) this.directCalls.push(call);
        if (
          ts.isCallExpression(call.expression) ||
          ts.isPropertyAccessExpression(call.expression)
        )
          this.scopes.push(call);
        if (!ts.isDecorator(n.parent)) this.sites.push(n);
        return;
      }
      case ts.SyntaxKind.Block:
        if (ts.isFunctionLike(n.parent)) {
          this.bodies.push(n as ts.Block);
          this.sites.push(n);
        }
        return;
      case ts.SyntaxKind.PropertyAccessExpression:
        if (!ts.isCallExpression(n.parent)) this.sites.push(n);
        return;
      case ts.SyntaxKind.SourceFile:
      case ts.SyntaxKind.Decorator:
      case ts.SyntaxKind.NewExpression:
      case ts.SyntaxKind.PropertyAssignment:
      case ts.SyntaxKind.JsxSelfClosingElement:
      case ts.SyntaxKind.JsxOpeningElement:
        this.sites.push(n);
    }
  }
}
