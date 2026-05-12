import * as ts from "typescript";
import type { SymbolInfo } from "../../types/adapter.js";
import type { Range } from "../../types/common.js";
import { rangeFromOffsets } from "../../utils/text.js";
import { sha256 } from "../../utils/hash.js";

export interface TsAstSymbol extends SymbolInfo {
  kind: "function" | "method" | "class" | "interface" | "type" | "variable" | "import" | "unknown";
  nodeKind: string;
  bodyRange?: Range;
}

export interface ParseTsResult {
  sourceFile: ts.SourceFile;
  symbols: TsAstSymbol[];
  diagnostics: ts.Diagnostic[];
}

export function scriptKindForPath(path: string): ts.ScriptKind {
  if (path.endsWith(".tsx")) return ts.ScriptKind.TSX;
  if (path.endsWith(".jsx")) return ts.ScriptKind.JSX;
  if (path.endsWith(".mjs") || path.endsWith(".cjs") || path.endsWith(".js")) return ts.ScriptKind.JS;
  return ts.ScriptKind.TS;
}

function nameText(name: ts.PropertyName | ts.BindingName | undefined): string | undefined {
  if (!name) return undefined;
  if (ts.isIdentifier(name)) return name.text;
  if (ts.isStringLiteral(name) || ts.isNumericLiteral(name)) return name.text;
  if (ts.isComputedPropertyName(name)) return name.expression.getText();
  return undefined;
}

function nodeRange(content: string, sf: ts.SourceFile, node: ts.Node): Range {
  return rangeFromOffsets(content, node.getStart(sf), node.getEnd());
}

function bodyRange(content: string, sf: ts.SourceFile, node: ts.Node): Range | undefined {
  const maybe = node as ts.FunctionDeclaration | ts.MethodDeclaration | ts.ConstructorDeclaration | ts.FunctionExpression | ts.ArrowFunction;
  const body = maybe.body;
  if (!body) return undefined;
  const start = body.getStart(sf);
  const end = body.getEnd();
  return rangeFromOffsets(content, start, end);
}

export function parseTs(path: string, content: string): ParseTsResult {
  const sourceFile = ts.createSourceFile(path, content, ts.ScriptTarget.Latest, true, scriptKindForPath(path));
  const symbols: TsAstSymbol[] = [];

  function push(kind: TsAstSymbol["kind"], name: string | undefined, node: ts.Node, container?: string): void {
    if (!name) return;
    symbols.push({
      kind,
      name,
      container,
      range: nodeRange(content, sourceFile, node),
      bodyRange: bodyRange(content, sourceFile, node),
      signatureHash: sha256(node.getText(sourceFile).slice(0, 500)),
      nodeKind: ts.SyntaxKind[node.kind],
      metadata: {
        jsTs: true,
        nodeKind: ts.SyntaxKind[node.kind],
      },
    });
  }

  function visit(node: ts.Node, container?: string): void {
    if (ts.isFunctionDeclaration(node)) {
      push("function", node.name?.text, node, container);
    } else if (ts.isClassDeclaration(node)) {
      const className = node.name?.text;
      push("class", className, node, container);
      for (const member of node.members) {
        if (ts.isMethodDeclaration(member) || ts.isGetAccessorDeclaration(member) || ts.isSetAccessorDeclaration(member)) {
          push("method", nameText(member.name), member, className);
        } else if (ts.isConstructorDeclaration(member)) {
          push("method", "constructor", member, className);
        }
      }
    } else if (ts.isInterfaceDeclaration(node)) {
      push("interface", node.name.text, node, container);
    } else if (ts.isTypeAliasDeclaration(node)) {
      push("type", node.name.text, node, container);
    } else if (ts.isImportDeclaration(node)) {
      const moduleName = ts.isStringLiteral(node.moduleSpecifier) ? node.moduleSpecifier.text : node.moduleSpecifier.getText(sourceFile);
      push("import", moduleName, node, container);
    } else if (ts.isVariableStatement(node)) {
      for (const decl of node.declarationList.declarations) {
        const name = nameText(decl.name);
        const init = decl.initializer;
        const isCallable = !!init && (ts.isArrowFunction(init) || ts.isFunctionExpression(init));
        push(isCallable ? "function" : "variable", name, node, container);
      }
    }
    ts.forEachChild(node, (child) => visit(child, container));
  }

  visit(sourceFile);
  symbols.sort((a, b) => (a.range.startOffset ?? 0) - (b.range.startOffset ?? 0));
  return { sourceFile, symbols, diagnostics: (sourceFile as any).parseDiagnostics ?? [] };
}

export function findTsSymbols(content: string, path: string, query?: { name?: string; kind?: string; container?: string }): TsAstSymbol[] {
  const parsed = parseTs(path, content);
  return parsed.symbols.filter((symbol) => {
    if (query?.name && symbol.name !== query.name) return false;
    if (query?.kind && query.kind !== "unknown" && symbol.kind !== query.kind) return false;
    if (query?.container && symbol.container !== query.container) return false;
    return true;
  });
}
