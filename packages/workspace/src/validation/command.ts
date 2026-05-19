import { execa } from "execa";

import { detectCommandRunToolRequirements } from "../providers/command-requirements.js";
import type { WorkspaceProviders } from "../types/provider.js";
import type { ValidateInput, ValidationResult, WorkspaceValidator } from "../types/validation.js";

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
  // execa 的 `reject: false` 让非零退出（lint/tsc 报错很常见）也直接拿到 result 对象，
  // 把 exitCode/stdout/stderr 摆平。spawn 真失败（ENOENT 等）仍抛错，由 catch 兜底。
  try {
    const result = await execa(options.command, options.args ?? [], {
      cwd: options.cwd ?? ctx.root,
      timeout: options.timeoutMs ?? 30_000,
      maxBuffer: 1024 * 1024 * 8,
      reject: false,
    });
    return {
      exitCode: result.exitCode ?? (result.failed ? 1 : 0),
      stdout: String(result.stdout ?? ""),
      stderr: String(result.stderr ?? ""),
      durationMs: Date.now() - startedAt,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const run = {
      command: options.command,
      args: options.args ?? [],
      cwd: options.cwd ?? ctx.root,
      timeoutMs: options.timeoutMs,
    };
    const toolRequirements = detectCommandRunToolRequirements({ run, stderr: message, error });
    return {
      exitCode: toolRequirements ? 127 : 1,
      stdout: "",
      stderr: message,
      durationMs: Date.now() - startedAt,
      toolRequirements,
    };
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
      return {
        ok,
        diagnostics: diagnostic,
        checks: [{ id: options.id, ok, diagnostics: diagnostic }],
        toolRequirements: result.toolRequirements,
      };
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
