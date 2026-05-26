import { isPresent } from "@velaros/core/typeGuards";

import type { PreparedTransaction } from "../types/edit.js";
import type { CorePolicy } from "../types/policy.js";
import type { ValidateInput, ValidationResult, WorkspaceValidator } from "../types/validation.js";
import { matchesAny } from "../utils/glob.js";

export interface ValidationContextCore {
  getTransaction(id: string): PreparedTransaction | undefined;
  policy: CorePolicy;
  readFile(path: string): Promise<string | undefined>;
}

export function scopeValidator(): WorkspaceValidator {
  return {
    id: "core.scope",
    canValidate() {
      return true;
    },
    validate(input: ValidateInput, ctxRaw: unknown): ValidationResult {
      const ctx = ctxRaw as ValidationContextCore;
      const diagnostics: ValidationResult["diagnostics"] = [];
      const tx = input.transactionId ? ctx.getTransaction(input.transactionId) : undefined;
      if (tx) {
        if (tx.changedFiles.length > ctx.policy.maxChangedFilesPerTransaction) {
          diagnostics.push({ severity: "error", message: `Changed too many files: ${tx.changedFiles.length}`, source: "core.scope" });
        }
        if (tx.changedLines > ctx.policy.maxChangedLinesPerTransaction) {
          diagnostics.push({ severity: "error", message: `Changed too many lines: ${tx.changedLines}`, source: "core.scope" });
        }
        for (const file of tx.changedFiles) {
          if (matchesAny(file, ctx.policy.protectedFiles)) {
            diagnostics.push({ severity: "error", message: `Protected file changed: ${file}`, path: file, source: "core.scope" });
          }
        }
      }
      return { ok: diagnostics.length === 0, diagnostics, checks: [{ id: "core.scope", ok: diagnostics.length === 0, diagnostics }] };
    },
  };
}

export function postconditionValidator(): WorkspaceValidator {
  return {
    id: "core.postcondition",
    canValidate(input) {
      return !!input.postconditions?.length;
    },
    async validate(input: ValidateInput, ctxRaw: unknown): Promise<ValidationResult> {
      const ctx = ctxRaw as ValidationContextCore;
      const diagnostics: ValidationResult["diagnostics"] = [];
      const tx = input.transactionId ? ctx.getTransaction(input.transactionId) : undefined;
      for (const post of input.postconditions ?? []) {
        if (post.type === "changed_files_allowlist" && tx) {
          const allow = post.value as string[];
          for (const file of tx.changedFiles) {
            if (!allow.includes(file)) diagnostics.push({ severity: "error", message: `Changed file not in allowlist: ${file}`, path: file, source: "core.postcondition" });
          }
        }
        if (post.type === "max_changed_lines" && tx) {
          const max = Number(post.value);
          if (tx.changedLines > max) diagnostics.push({ severity: "error", message: `Changed lines ${tx.changedLines} exceeds max ${max}`, source: "core.postcondition" });
        }
        if ((post.type === "must_contain" || post.type === "must_not_contain") && tx) {
          const needle = String(post.value);
          for (const file of tx.changedFiles) {
            const content = await ctx.readFile(file);
            if (!isPresent(content)) continue;
            if (post.type === "must_contain" && !content.includes(needle)) diagnostics.push({ severity: "error", message: `File must contain: ${needle}`, path: file, source: "core.postcondition" });
            if (post.type === "must_not_contain" && content.includes(needle)) diagnostics.push({ severity: "error", message: `File must not contain: ${needle}`, path: file, source: "core.postcondition" });
          }
        }
      }
      return { ok: diagnostics.length === 0, diagnostics, checks: [{ id: "core.postcondition", ok: diagnostics.length === 0, diagnostics }] };
    },
  };
}
