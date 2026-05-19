import type { Diagnostic } from "./common.js";
import type { CommandToolRequirement } from "./provider.js";

export interface ValidateInput {
  transactionId?: string;
  paths?: string[];
  checks?: string[];
  postconditions?: Postcondition[];
}

export interface ValidationCheckResult {
  id: string;
  ok: boolean;
  diagnostics?: Diagnostic[];
  metadata?: unknown;
}

export interface ValidationResult {
  ok: boolean;
  diagnostics: Diagnostic[];
  checks: ValidationCheckResult[];
  toolRequirements?: CommandToolRequirement[];
}

export interface Postcondition {
  type:
    | "must_contain"
    | "must_not_contain"
    | "must_keep_symbol"
    | "must_modify_symbol"
    | "must_not_modify_symbol"
    | "changed_files_allowlist"
    | "max_changed_lines"
    | "schema_valid"
    | "layout_preserved"
    | "formula_preserved"
    | "custom";
  value: unknown;
}

export interface WorkspaceValidator {
  id: string;
  canValidate(input: ValidateInput): boolean;
  validate(input: ValidateInput, ctx: unknown): Promise<ValidationResult> | ValidationResult;
}
