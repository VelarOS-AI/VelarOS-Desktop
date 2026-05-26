import { isPresent } from "@velaros/core/typeGuards";

import { WorkspaceError } from "../errors.js";
import type { PreparedPatch } from "../types/edit.js";
import type { PatchStrategy, PatchStrategyInput } from "../types/patch.js";
import { unifiedDiff } from "../utils/diff.js";
import { id } from "../utils/id.js";
import { countChangedLines } from "../utils/text.js";

function pointerParts(pointer: string): string[] {
  if (pointer === "") return [];
  if (!pointer.startsWith("/")) throw new WorkspaceError("INVALID_INPUT", `Invalid JSON pointer: ${pointer}`);
  return pointer.slice(1).split("/").map((p) => p.replace(/~1/g, "/").replace(/~0/g, "~"));
}

function setAt(root: any, pointer: string, value: any, mode: "add" | "replace" | "remove") {
  const parts = pointerParts(pointer);
  if (parts.length === 0) return mode === "remove" ? undefined : value;
  let cur = root;
  for (let i = 0; i < parts.length - 1; i++) {
    const key = parts[i];
    if (!isPresent(cur[key])) cur[key] = /^\d+$/.test(parts[i + 1]) ? [] : {};
    cur = cur[key];
  }
  const last = parts[parts.length - 1];
  if (Array.isArray(cur)) {
    const idx = last === "-" ? cur.length : Number(last);
    if (mode === "remove") cur.splice(idx, 1);
    else if (mode === "add") cur.splice(idx, 0, value);
    else cur[idx] = value;
  } else if (mode === "remove") delete cur[last];
    else cur[last] = value;
  return root;
}

export function jsonPatchStrategy(): PatchStrategy {
  return {
    id: "core.json-patch",
    priority: 50,
    canHandle(input: PatchStrategyInput) {
      return input.intent.operation.type === "json_patch";
    },
    prepare(input: PatchStrategyInput): PreparedPatch[] {
      const snap = input.snapshot;
      if (!snap?.content) throw new WorkspaceError("TARGET_NOT_FOUND", "JSON patch requires text snapshot");
      let data: any;
      try {
        data = JSON.parse(snap.content);
      } catch (error) {
        throw new WorkspaceError("VALIDATION_FAILED", `Invalid JSON before patch: ${(error as Error).message}`);
      }
      const op: any = input.intent.operation;
      for (const p of op.patches) data = setAt(data, p.path, p.value, p.op);
      const newContent = `${JSON.stringify(data, null, 2)}\n`;
      const diff = unifiedDiff(snap.path, snap.content, newContent);
      const changedLines = countChangedLines(diff);
      const prepared: PreparedPatch = {
        patchId: id("patch"),
        strategyId: "core.json-patch",
        path: snap.path,
        baseRevision: snap.revision,
        oldContent: snap.content,
        newContent,
        diff,
        changedLines,
        risk: changedLines > 60 ? "medium" : "low",
      };
      return [prepared];
    },
  };
}
