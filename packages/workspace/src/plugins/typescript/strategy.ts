import { isPresent } from "@velaros/core/typeGuards";

import { WorkspaceError } from "../../errors.js";
import type { PreparedPatch } from "../../types/edit.js";
import type { PatchStrategy, PatchStrategyInput } from "../../types/patch.js";
import { unifiedDiff } from "../../utils/diff.js";
import { id } from "../../utils/id.js";
import { countChangedLines } from "../../utils/text.js";

import { parseTs } from "./ast.js";

function patch(path: string, baseRevision: string | undefined, oldContent: string, newContent: string, metadata?: Record<string, any>): PreparedPatch {
  const diff = unifiedDiff(path, oldContent, newContent);
  const changedLines = countChangedLines(diff);
  return {
    patchId: id("patch"),
    strategyId: "velaros.typescript.symbol-patch",
    path,
    baseRevision,
    oldContent,
    newContent,
    diff,
    changedLines,
    risk: changedLines > 200 ? "high" : changedLines > 60 ? "medium" : "low",
    metadata,
  };
}

function findSymbolRange(input: PatchStrategyInput): { start: number; end: number } {
  const content = input.snapshot?.content ?? "";
  const op: any = input.intent.operation;
  if (isPresent(input.target?.range?.startOffset) && isPresent(input.target.range.endOffset)) {
    return { start: input.target.range.startOffset, end: input.target.range.endOffset };
  }
  const symbolRef = op.symbol;
  if (!symbolRef || !input.snapshot) throw new WorkspaceError("TARGET_NOT_FOUND", "replace_symbol requires targetId or operation.symbol plus snapshot");
  const parsed = parseTs(input.snapshot.path, content);
  const matches = parsed.symbols.filter((symbol) => {
    if (symbol.name !== symbolRef.name) return false;
    if (symbolRef.kind && symbolRef.kind !== "any" && symbol.kind !== symbolRef.kind) return false;
    if (symbolRef.container && symbol.container !== symbolRef.container) return false;
    return true;
  });
  if (matches.length !== 1) {
    throw new WorkspaceError(matches.length === 0 ? "TARGET_NOT_FOUND" : "AMBIGUOUS_TARGET", `replace_symbol expected one match, found ${matches.length}`);
  }
  return { start: matches[0].range.startOffset ?? 0, end: matches[0].range.endOffset ?? 0 };
}

function replaceSymbol(input: PatchStrategyInput): PreparedPatch[] {
  if (!input.snapshot || input.snapshot.isBinary) throw new WorkspaceError("NOT_SUPPORTED", "replace_symbol requires a JS/TS text snapshot");
  const op: any = input.intent.operation;
  const content = input.snapshot.content ?? "";
  let { start, end } = findSymbolRange(input);
  if (op.replaceBodyOnly) {
    const bodyRange = input.target?.metadata?.bodyRange as
      | { startOffset?: number; endOffset?: number }
      | undefined;
    if (!bodyRange?.startOffset || !bodyRange?.endOffset) throw new WorkspaceError("TARGET_NOT_FOUND", "replaceBodyOnly requires a symbol body range");
    start = bodyRange.startOffset;
    end = bodyRange.endOffset;
  }
  const newContent = content.slice(0, start) + op.replacement + content.slice(end);
  return [patch(input.snapshot.path, input.snapshot.revision, content, newContent, { op: "replace_symbol", targetId: input.intent.targetId })];
}

function insertAroundSymbol(input: PatchStrategyInput): PreparedPatch[] {
  if (!input.snapshot || input.snapshot.isBinary) throw new WorkspaceError("NOT_SUPPORTED", "insert_around_symbol requires a JS/TS text snapshot");
  const op: any = input.intent.operation;
  const content = input.snapshot.content ?? "";
  const { start, end } = findSymbolRange(input);
  const at = op.position === "before" ? start : end;
  const newContent = content.slice(0, at) + op.text + content.slice(at);
  return [patch(input.snapshot.path, input.snapshot.revision, content, newContent, { op: "insert_around_symbol", targetId: input.intent.targetId })];
}

function importStatement(op: any): string {
  if (op.sideEffectOnly) return `import "${op.module}";`;
  if (op.namespaceImport) return `import * as ${op.namespaceImport} from "${op.module}";`;
  const named = op.named?.length ? `{ ${[...new Set(op.named)].join(", ")} }` : "";
  if (op.defaultImport && named) return `import ${op.defaultImport}, ${named} from "${op.module}";`;
  if (op.defaultImport) return `import ${op.defaultImport} from "${op.module}";`;
  return `import ${named} from "${op.module}";`;
}

function addImport(input: PatchStrategyInput): PreparedPatch[] {
  if (!input.snapshot || input.snapshot.isBinary) throw new WorkspaceError("NOT_SUPPORTED", "add_import requires a JS/TS text snapshot");
  const op: any = input.intent.operation;
  const content = input.snapshot.content ?? "";
  const parsed = parseTs(input.snapshot.path, content);
  const imports = parsed.symbols.filter((s) => s.kind === "import");
  const existing = imports.find((symbol) => symbol.name === op.module);
  if (existing && op.sideEffectOnly) {
    return [patch(input.snapshot.path, input.snapshot.revision, content, content, { op: "add_import", noop: true })];
  }
  // Conservative merge: if an import from the same module exists and there are named imports, append missing names inside braces.
  if (existing && op.named?.length) {
    const oldStmt = content.slice(existing.range.startOffset ?? 0, existing.range.endOffset ?? 0);
    const braceMatch = oldStmt.match(/\{([^}]*)\}/);
    if (braceMatch) {
      const current = braceMatch[1].split(",").map((s: string) => s.trim()).filter(Boolean);
      const merged = [...new Set([...current, ...op.named])];
      if (merged.length === current.length) return [patch(input.snapshot.path, input.snapshot.revision, content, content, { op: "add_import", noop: true })];
      const newStmt = oldStmt.replace(/\{[^}]*\}/, `{ ${merged.join(", ")} }`);
      const start = existing.range.startOffset ?? 0;
      const end = existing.range.endOffset ?? 0;
      return [patch(input.snapshot.path, input.snapshot.revision, content, content.slice(0, start) + newStmt + content.slice(end), { op: "add_import", merge: true })];
    }
  }
  const lastImport = imports.at(-1);
  const stmt = importStatement(op);
  const at = lastImport?.range?.endOffset ?? 0;
  const prefix = at === 0 ? "" : content.slice(at, at + 1) === "\n" ? "" : "\n";
  const suffix = at === 0 ? "\n" : "\n";
  const newContent = content.slice(0, at) + prefix + stmt + suffix + content.slice(at);
  return [patch(input.snapshot.path, input.snapshot.revision, content, newContent, { op: "add_import", module: op.module })];
}

function removeImport(input: PatchStrategyInput): PreparedPatch[] {
  if (!input.snapshot || input.snapshot.isBinary) throw new WorkspaceError("NOT_SUPPORTED", "remove_import requires a JS/TS text snapshot");
  const op: any = input.intent.operation;
  const content = input.snapshot.content ?? "";
  const parsed = parseTs(input.snapshot.path, content);
  const imports = parsed.symbols.filter((s) => s.kind === "import" && (!op.module || s.name === op.module));
  if (!imports.length) throw new WorkspaceError("TARGET_NOT_FOUND", `Import not found: ${op.module ?? op.name ?? "<any>"}`);
  if (imports.length > 1 && !op.module) throw new WorkspaceError("AMBIGUOUS_TARGET", `remove_import found ${imports.length} imports; specify module`);
  const target = imports[0];
  const start = target.range.startOffset ?? 0;
  let end = target.range.endOffset ?? 0;
  if (content[end] === "\n") end++;
  // If name is supplied, try to remove only from named list.
  if (op.name) {
    const stmt = content.slice(start, end);
    const braceMatch = stmt.match(/\{([^}]*)\}/);
    if (!braceMatch) throw new WorkspaceError("TARGET_NOT_FOUND", `Named import not found: ${op.name}`);
    const current = braceMatch[1].split(",").map((s: string) => s.trim()).filter(Boolean);
    const next = current.filter((name: string) => name !== op.name);
    if (next.length === current.length) throw new WorkspaceError("TARGET_NOT_FOUND", `Named import not found: ${op.name}`);
    if (next.length > 0) {
      const newStmt = stmt.replace(/\{[^}]*\}/, `{ ${next.join(", ")} }`);
      return [patch(input.snapshot.path, input.snapshot.revision, content, content.slice(0, start) + newStmt + content.slice(end), { op: "remove_import", name: op.name })];
    }
  }
  return [patch(input.snapshot.path, input.snapshot.revision, content, content.slice(0, start) + content.slice(end), { op: "remove_import", module: op.module })];
}

export function typescriptPatchStrategy(): PatchStrategy {
  return {
    id: "velaros.typescript.symbol-patch",
    priority: 100,
    canHandle(input: PatchStrategyInput) {
      return ["replace_symbol", "insert_around_symbol", "add_import", "remove_import"].includes((input.intent.operation as any).type);
    },
    prepare(input: PatchStrategyInput): PreparedPatch[] {
      const type = (input.intent.operation as any).type;
      if (type === "replace_symbol") return replaceSymbol(input);
      if (type === "insert_around_symbol") return insertAroundSymbol(input);
      if (type === "add_import") return addImport(input);
      if (type === "remove_import") return removeImport(input);
      throw new WorkspaceError("NOT_SUPPORTED", `Unsupported TypeScript patch operation: ${type}`);
    },
  };
}
