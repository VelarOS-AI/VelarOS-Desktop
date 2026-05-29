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
    if (trimmed.startsWith("#!") || trimmed === "'use strict';" || trimmed === '"use strict";' || trimmed.isEmpty) {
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
      return ["replace_symbol", "insert_around_symbol", "insert_before_symbol", "insert_after_symbol", "add_import", "remove_import"].includes(input.intent.operation.type);
    },
    prepare(input: PatchStrategyInput): PreparedPatch[] {
      const op: any = input.intent.operation;
      const snap = input.snapshot;
      if (!snap || snap.isBinary || !isPresent(snap.content)) throw new WorkspaceError("NOT_SUPPORTED", "JS/TS patch 需要文本 snapshot");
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
            const hasNamedImports = !!op.named && !op.named.isEmpty;
            const defaultPart = op.defaultImport ? `${op.defaultImport}${hasNamedImports ? ", " : ""}` : "";
            const namedPart = hasNamedImports ? `{ ${op.named.join(", ")} } ` : "";
            rawImport = `import ${defaultPart}${namedPart}from "${op.module}"`;
          }
        }
        if (!rawImport) throw new WorkspaceError("INVALID_INPUT", "add_import 需要 importStatement 或 module");
        const stmt = normalizeImport(rawImport);
        if (!isFalse(op.dedupe) && content.includes(stmt)) return [];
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
          // op.module 是 op.moduleSpecifier 的别名。
          const specifier = op.moduleSpecifier ?? op.module;
          const re = new RegExp(`^.*from\\s+["']${String(specifier).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}["'];?\\s*$`, "m");
          const match = re.exec(content);
          if (match) {
            start = match.index;
            end = match.index + match[0].length;
          }
        } else if (op.name) {
          // 从任意 import 行里移除指定 named import。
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
        if (start < 0 || end < 0) throw new WorkspaceError("TARGET_NOT_FOUND", "未找到 import 语句");
        if (content[end] === "\n") end++;
        const newContent = content.slice(0, start) + content.slice(end);
        return [makePatch(snap.path, snap.revision, content, newContent, { op: "remove_import", startOffset: start, endOffset: end })];
      }

      if (!input.target?.range || !isPresent(input.target.range.startOffset) || !isPresent(input.target.range.endOffset)) {
        throw new WorkspaceError("TARGET_NOT_FOUND", `${op.type} 需要已解析的 symbol target`);
      }
      const start = input.target.range.startOffset;
      const end = input.target.range.endOffset;

      if (op.type === "replace_symbol") {
        let replaceStart = start;
        let replaceEnd = end;
        if (op.mode === "body") {
          // 找到函数/方法体的左花括号。
          const bodyOpen = content.indexOf("{", start);
          if (bodyOpen !== -1 && bodyOpen < end) {
            replaceStart = bodyOpen + 1;
            // 找到匹配的右花括号（end 前最后一个 "}"）。
            replaceEnd = content.lastIndexOf("}", end - 1);
            // 安全兜底：范围异常时回退为整体替换。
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
      if (op.type === "insert_around_symbol") {
        const at = op.position === "before" ? start : end;
        const newContent = content.slice(0, at) + op.text + content.slice(at);
        return [makePatch(snap.path, snap.revision, content, newContent, { op: "insert_around_symbol", targetId: input.target.targetId, startOffset: at, endOffset: at })];
      }
      throw new WorkspaceError("NOT_SUPPORTED", `不支持的 JS/TS 操作：${op.type}`);
    },
  };
}
