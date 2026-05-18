import { WorkspaceError } from "../errors.js";
import type { PreparedPatch } from "../types/edit.js";
import type { PatchStrategy, PatchStrategyInput } from "../types/patch.js";
import { unifiedDiff } from "../utils/diff.js";
import { id } from "../utils/id.js";
import { countChangedLines } from "../utils/text.js";

function makePatch(path: string, baseRevision: string | undefined, oldContent: string, newContent: string, metadata?: Record<string, any>): PreparedPatch {
  const diff = unifiedDiff(path, oldContent, newContent);
  const changedLines = countChangedLines(diff);
  return {
    patchId: id("patch"),
    strategyId: "jsts.patch",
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

function importInsertOffset(content: string): number {
  const lines = content.split("\n");
  let offset = 0;
  let lastImportEnd = 0;
  let sawImport = false;
  for (const line of lines) {
    const trimmed = line.trim();
    const lineEnd = offset + line.length + 1;
    if (trimmed.startsWith("#!") || trimmed === "'use strict';" || trimmed === '"use strict";' || trimmed === "") {
      offset = lineEnd;
      continue;
    }
    if (/^import\s/.test(trimmed)) {
      sawImport = true;
      lastImportEnd = lineEnd;
      offset = lineEnd;
      continue;
    }
    break;
  }
  return sawImport ? lastImportEnd : offset;
}

function normalizeImport(statement: string): string {
  const trimmed = statement.trim();
  return trimmed.endsWith(";") ? trimmed : `${trimmed};`;
}

export function jsTsPatchStrategy(): PatchStrategy {
  return {
    id: "jsts.patch",
    priority: 90,
    canHandle(input: PatchStrategyInput) {
      return ["replace_symbol", "insert_before_symbol", "insert_after_symbol", "add_import", "remove_import"].includes(input.intent.operation.type);
    },
    prepare(input: PatchStrategyInput): PreparedPatch[] {
      const op: any = input.intent.operation;
      const snap = input.snapshot;
      if (!snap || snap.isBinary || snap.content == null) throw new WorkspaceError("NOT_SUPPORTED", "JS/TS patch requires a text snapshot");
      const content = snap.content;

      if (op.type === "add_import") {
        let rawImport: string | undefined;
        if (op.importStatement) {
          rawImport = op.importStatement;
        } else if (op.module) {
          if (op.sideEffectOnly) {
            rawImport = `import "${op.module}"`;
          } else if (op.namespaceImport) {
            rawImport = `import * as ${op.namespaceImport} from "${op.module}"`;
          } else {
            const defaultPart = op.defaultImport ? `${op.defaultImport}${op.named?.length ? ", " : ""}` : "";
            const namedPart = op.named?.length ? `{ ${op.named.join(", ")} } ` : "";
            rawImport = `import ${defaultPart}${namedPart}from "${op.module}"`;
          }
        }
        if (!rawImport) throw new WorkspaceError("INVALID_INPUT", "add_import requires importStatement or module");
        const stmt = normalizeImport(rawImport);
        if (!Object.is(op.dedupe, false) && content.includes(stmt)) return [];
        const at = importInsertOffset(content);
        const prefix = at > 0 && !content.slice(0, at).endsWith("\n") ? "\n" : "";
        const suffix = content.slice(at).startsWith("\n") || at === content.length ? "" : "\n";
        const newContent = `${content.slice(0, at) + prefix + stmt  }\n${  suffix  }${content.slice(at)}`;
        return [makePatch(snap.path, snap.revision, content, newContent, { op: "add_import", startOffset: at, endOffset: at })];
      }

      if (op.type === "remove_import") {
        let start = -1;
        let end = -1;
        if (op.importStatement) {
          const stmt = normalizeImport(op.importStatement);
          start = content.indexOf(stmt);
          end = start >= 0 ? start + stmt.length : -1;
        } else if (op.moduleSpecifier || op.module) {
          // op.module is an alias for op.moduleSpecifier
          const specifier = op.moduleSpecifier ?? op.module;
          const re = new RegExp(`^.*from\\s+["']${String(specifier).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}["'];?\\s*$`, "m");
          const match = re.exec(content);
          if (match) {
            start = match.index;
            end = match.index + match[0].length;
          }
        } else if (op.name) {
          // Remove a specific named import from any import line
          const re = new RegExp(`^(import\\s+.*?)\\b${String(op.name).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b,?\\s*(.*from.*)$`, "m");
          const match = re.exec(content);
          if (match) {
            start = match.index;
            end = match.index + match[0].length;
            const cleaned = (match[1] + match[2]).replace(/,\s*}/, " }").replace(/{\s*}/, "{}");
            if (start >= 0) {
              const newContent = content.slice(0, start) + cleaned.trimEnd() + content.slice(end);
              return [makePatch(snap.path, snap.revision, content, newContent, { op: "remove_import", startOffset: start, endOffset: end })];
            }
          }
        }
        if (start < 0 || end < 0) throw new WorkspaceError("TARGET_NOT_FOUND", "Import statement not found");
        if (content[end] === "\n") end++;
        const newContent = content.slice(0, start) + content.slice(end);
        return [makePatch(snap.path, snap.revision, content, newContent, { op: "remove_import", startOffset: start, endOffset: end })];
      }

      if (!input.target?.range || input.target.range.startOffset == null || input.target.range.endOffset == null) {
        throw new WorkspaceError("TARGET_NOT_FOUND", `${op.type} requires a resolved symbol target`);
      }
      const start = input.target.range.startOffset;
      const end = input.target.range.endOffset;

      if (op.type === "replace_symbol") {
        let replaceStart = start;
        let replaceEnd = end;
        if (op.mode === "body") {
          // Find the opening brace of the function/method body
          const bodyOpen = content.indexOf("{", start);
          if (bodyOpen !== -1 && bodyOpen < end) {
            replaceStart = bodyOpen + 1;
            // Find the matching closing brace (last "}" before end)
            replaceEnd = content.lastIndexOf("}", end - 1);
            // Safety: if degenerate range, fall back to whole replacement
            if (replaceEnd <= replaceStart) { replaceStart = start; replaceEnd = end; }
          }
        }
        const newContent = content.slice(0, replaceStart) + op.replacement + content.slice(replaceEnd);
        return [makePatch(snap.path, snap.revision, content, newContent, { op: "replace_symbol", mode: op.mode ?? "whole", targetId: input.target.targetId, startOffset: replaceStart, endOffset: replaceEnd })];
      }
      if (op.type === "insert_before_symbol") {
        const newContent = content.slice(0, start) + op.text + content.slice(start);
        return [makePatch(snap.path, snap.revision, content, newContent, { op: "insert_before_symbol", targetId: input.target.targetId, startOffset: start, endOffset: start })];
      }
      if (op.type === "insert_after_symbol") {
        const newContent = content.slice(0, end) + op.text + content.slice(end);
        return [makePatch(snap.path, snap.revision, content, newContent, { op: "insert_after_symbol", targetId: input.target.targetId, startOffset: end, endOffset: end })];
      }
      throw new WorkspaceError("NOT_SUPPORTED", `Unsupported JS/TS operation: ${op.type}`);
    },
  };
}
