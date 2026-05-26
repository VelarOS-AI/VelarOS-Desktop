import { WorkspaceError } from "../errors.js";
import type { PreparedPatch } from "../types/edit.js";
import type { PatchStrategy, PatchStrategyInput } from "../types/patch.js";
import { unifiedDiff } from "../utils/diff.js";
import { id } from "../utils/id.js";
import { countChangedLines, uniqueIndexOf } from "../utils/text.js";

function isPresent<T>(value: T | null | undefined): value is T {
  return value !== null && value !== undefined;
}

function patch(path: string, baseRevision: string | undefined, oldContent: string, newContent: string, strategyId: string, metadata?: Record<string, unknown>): PreparedPatch {
  const diff = unifiedDiff(path, oldContent, newContent);
  const changedLines = countChangedLines(diff);
  return {
    patchId: id("patch"),
    strategyId,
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

export function textPatchStrategy(): PatchStrategy {
  return {
    id: "core.text-patch",
    priority: 10,
    canHandle(input: PatchStrategyInput) {
      return [
        "replace_text",
        "insert_text",
        "insert_text_at_anchor",
        "append_text",
        "prepend_text",
        "delete_text",
        "create_file",
        "delete_file",
        "rename_file",
      ].includes(input.intent.operation.type);
    },
    prepare(input: PatchStrategyInput): PreparedPatch[] {
      const op: any = input.intent.operation;
      if (op.type === "create_file") {
        return [patch(op.path, undefined, "", op.content, "core.text-patch", { op: "create_file", overwrite: !!op.overwrite })];
      }
      if (op.type === "delete_file") {
        const snap = input.snapshot;
        if (!snap?.exists) throw new WorkspaceError("TARGET_NOT_FOUND", `Cannot delete missing file: ${op.path}`);
        return [patch(op.path, snap.revision, snap.content ?? "", "", "core.text-patch", { op: "delete_file" })];
      }
      if (op.type === "rename_file") {
        const snap = input.snapshot;
        if (!snap?.exists) throw new WorkspaceError("TARGET_NOT_FOUND", `Cannot rename missing file: ${op.from}`);
        return [
          patch(op.from, snap.revision, snap.content ?? "", "", "core.text-patch", { op: "rename_file_delete", to: op.to }),
          patch(op.to, undefined, "", snap.content ?? "", "core.text-patch", { op: "rename_file_create", from: op.from }),
        ];
      }

      const snap = input.snapshot;
      if (!snap) {
        const pathHint = input.target?.path ?? op?.path ?? op?.from ?? "(unknown path)";
        throw new WorkspaceError(
          "NOT_SUPPORTED",
          `Text patch requires a loaded text snapshot; none was available for this operation (path hint: ${pathHint}).`,
          { operationType: op?.type, pathHint },
          "Ensure the operation resolves to a file path (or targetId). Call velaros_workspace_read for bounded content plus revision, then retry velaros_workspace_prepare_edit."
        );
      }
      if (snap.isBinary) {
        throw new WorkspaceError(
          "NOT_SUPPORTED",
          `Text patch cannot edit binary files (${snap.path}).`,
          { path: snap.path },
          "Use a non-text workflow for binary assets."
        );
      }
      const content = snap.content ?? "";
      let start = input.target?.range?.startOffset;
      let end = input.target?.range?.endOffset;

      if (op.type === "replace_text") {
        if (op.oldText) {
          const found = uniqueIndexOf(content, op.oldText);
          const expected = input.intent.constraints?.expectedMatches ?? input.target?.expectedMatches ?? 1;
          if (found.count !== expected) {
            throw new WorkspaceError(
              found.count === 0 ? "TARGET_NOT_FOUND" : "AMBIGUOUS_TARGET",
              `replace_text expected ${expected} match(es), found ${found.count}`,
              { expected, actual: found.count },
              "Resolve the target with a more specific anchor or exact snippet."
            );
          }
          start = found.index;
          end = found.index + op.oldText.length;
          // Validate anchors.mustContain against the matched text window
          const anchors = op.anchors ?? input.target?.anchors;
          if (anchors?.mustContain) {
            const window = content.slice(start, end);
            for (const required of anchors.mustContain) {
              if (!window.includes(required)) {
                throw new WorkspaceError(
                  "AMBIGUOUS_TARGET",
                  `replace_text anchor mustContain not satisfied: "${required}" not found in matched text`,
                  { required }
                );
              }
            }
          }
        }
        if (!isPresent(start) || !isPresent(end)) {
          throw new WorkspaceError("TARGET_NOT_FOUND", "replace_text requires a resolved target range or oldText");
        }
        const newContent = content.slice(0, start) + op.newText + content.slice(end);
        return [patch(snap.path, snap.revision, content, newContent, "core.text-patch", { op: "replace_text", startOffset: start, endOffset: end })];
      }

      if (op.type === "insert_text") {
        if (!isPresent(start) || !isPresent(end)) throw new WorkspaceError("TARGET_NOT_FOUND", "insert_text requires a resolved target range");
        const at = op.position === "before" ? start : end;
        const newContent = content.slice(0, at) + op.text + content.slice(at);
        return [patch(snap.path, snap.revision, content, newContent, "core.text-patch", { op: "insert_text", startOffset: at, endOffset: at })];
      }

      if (op.type === "insert_text_at_anchor") {
        if (!op.anchorText) throw new WorkspaceError("INVALID_INPUT", "insert_text_at_anchor requires anchorText");
        const found = uniqueIndexOf(content, op.anchorText);
        const expected = op.expectedMatches ?? 1;
        if (found.count !== expected) {
          throw new WorkspaceError(
            found.count === 0 ? "TARGET_NOT_FOUND" : "AMBIGUOUS_TARGET",
            `insert_text_at_anchor expected ${expected} anchor match(es), found ${found.count}`,
            { expected, actual: found.count },
            "Use a more specific anchorText or re-read the file and choose another operation."
          );
        }
        if (op.skipIfAlreadyPresent && content.includes(op.text)) {
          return [patch(snap.path, snap.revision, content, content, "core.text-patch", { op: "insert_text_at_anchor", noop: true })];
        }
        const at = op.position === "before" ? found.index : found.index + op.anchorText.length;
        const newContent = content.slice(0, at) + op.text + content.slice(at);
        return [
          patch(snap.path, snap.revision, content, newContent, "core.text-patch", {
            op: "insert_text_at_anchor",
            anchorText: op.anchorText,
            position: op.position,
            startOffset: at,
            endOffset: at,
          }),
        ];
      }

      if (op.type === "append_text") {
        const newContent = op.skipIfAlreadyPresent && content.includes(op.text) ? content : content + op.text;
        return [patch(snap.path, snap.revision, content, newContent, "core.text-patch", { op: "append_text" })];
      }

      if (op.type === "prepend_text") {
        const newContent = op.skipIfAlreadyPresent && content.includes(op.text) ? content : op.text + content;
        return [patch(snap.path, snap.revision, content, newContent, "core.text-patch", { op: "prepend_text" })];
      }

      if (op.type === "delete_text") {
        if (op.oldText) {
          const found = uniqueIndexOf(content, op.oldText);
          if (found.count !== 1) throw new WorkspaceError(found.count === 0 ? "TARGET_NOT_FOUND" : "AMBIGUOUS_TARGET", `delete_text expected one match, found ${found.count}`);
          start = found.index;
          end = found.index + op.oldText.length;
        }
        if (!isPresent(start) || !isPresent(end)) throw new WorkspaceError("TARGET_NOT_FOUND", "delete_text requires a resolved target range or oldText");
        const newContent = content.slice(0, start) + content.slice(end);
        return [patch(snap.path, snap.revision, content, newContent, "core.text-patch", { op: "delete_text", startOffset: start, endOffset: end })];
      }

      throw new WorkspaceError("NOT_SUPPORTED", `Unsupported text operation: ${op.type}`);
    },
  };
}
