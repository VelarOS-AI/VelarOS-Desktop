import { execFile } from "node:child_process";
import { promisify } from "node:util";

import type { WorkspaceProviders } from "../types/provider.js";
import type { ValidateInput, ValidationResult, WorkspaceValidator } from "../types/validation.js";

const execFileAsync = promisify(execFile);

export interface CommandValidationContext {
  root: string;
  providers?: WorkspaceProviders;
}

export interface CommandValidatorOptions {
  id: string;
  command: string;
  args?: string[];
  fileExtensions?: string[];
  timeoutMs?: number;
  cwd?: string;
  when?: (input: ValidateInput) => boolean;
}

async function runCommand(options: CommandValidatorOptions, ctx: CommandValidationContext) {
  const startedAt = Date.now();
  if (ctx.providers?.command) {
    return ctx.providers.command.run({ command: options.command, args: options.args ?? [], cwd: options.cwd ?? ctx.root, timeoutMs: options.timeoutMs });
  }
  try {
    const res = await execFileAsync(options.command, options.args ?? [], {
      cwd: options.cwd ?? ctx.root,
      timeout: options.timeoutMs ?? 30_000,
      maxBuffer: 1024 * 1024 * 8,
    });
    return { exitCode: 0, stdout: String(res.stdout ?? ""), stderr: String(res.stderr ?? ""), durationMs: Date.now() - startedAt };
  } catch (error: any) {
    return { exitCode: typeof error.code === "number" ? error.code : 1, stdout: String(error.stdout ?? ""), stderr: String(error.stderr ?? error.message ?? ""), durationMs: Date.now() - startedAt };
  }
}

export function commandValidator(options: CommandValidatorOptions): WorkspaceValidator {
  return {
    id: options.id,
    canValidate(input) {
      if (options.when && !options.when(input)) return false;
      if (!options.fileExtensions?.length) return true;
      const paths = input.paths ?? [];
      return paths.some((p) => options.fileExtensions!.some((ext) => p.endsWith(ext)));
    },
    async validate(input: ValidateInput, ctxRaw: unknown): Promise<ValidationResult> {
      const ctx = ctxRaw as CommandValidationContext;
      const result = await runCommand(options, ctx);
      const ok = result.exitCode === 0;
      const message = [result.stdout, result.stderr].filter(Boolean).join("\n").trim();
      const diagnostic = ok ? [] : [{ severity: "error" as const, message: message || `${options.command} failed with exit code ${result.exitCode}`, source: options.id }];
      return { ok, diagnostics: diagnostic, checks: [{ id: options.id, ok, diagnostics: diagnostic }] };
    },
  };
}

export function prettierValidator(args = ["prettier", "--check", "."]): WorkspaceValidator {
  return commandValidator({ id: "external.prettier", command: "npx", args, fileExtensions: [".js", ".jsx", ".ts", ".tsx", ".json", ".md"], timeoutMs: 60_000 });
}

export function eslintValidator(args = ["eslint", "."]): WorkspaceValidator {
  return commandValidator({ id: "external.eslint", command: "npx", args, fileExtensions: [".js", ".jsx", ".ts", ".tsx"], timeoutMs: 60_000 });
}

export function tscValidator(args = ["tsc", "--noEmit"]): WorkspaceValidator {
  return commandValidator({ id: "external.tsc", command: "npx", args, fileExtensions: [".ts", ".tsx"], timeoutMs: 120_000 });
}
