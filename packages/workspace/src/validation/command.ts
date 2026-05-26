import { execa } from "execa";

import { isPlainObject, isString } from "@velaros/core/typeGuards";

import { detectCommandRunToolRequirements } from "../providers/command-requirements.js";
import type { FixInput, FixResult, WorkspaceFixContext, WorkspaceFixer } from "../types/fix.js";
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

async function runFixCommand(
  ctx: WorkspaceFixContext,
  input: {
    command: string;
    args: string[];
    stdin: string;
    timeoutMs?: number;
  },
) {
  const startedAt = Date.now();
  const providers = ctx.providers as WorkspaceProviders | undefined;
  if (providers?.command) {
    return providers.command.run({
      command: input.command,
      args: input.args,
      cwd: ctx.root,
      timeoutMs: input.timeoutMs,
      stdin: input.stdin,
    });
  }
  try {
    const result = await execa(input.command, input.args, {
      cwd: ctx.root,
      timeout: input.timeoutMs ?? 30_000,
      maxBuffer: 1024 * 1024 * 8,
      reject: false,
      input: input.stdin,
    });
    return {
      exitCode: result.exitCode ?? (result.failed ? 1 : 0),
      stdout: String(result.stdout ?? ""),
      stderr: String(result.stderr ?? ""),
      durationMs: Date.now() - startedAt,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const toolRequirements = detectCommandRunToolRequirements({
      run: { command: input.command, args: input.args, cwd: ctx.root, timeoutMs: input.timeoutMs },
      stderr: message,
      error,
    });
    return {
      exitCode: toolRequirements ? 127 : 1,
      stdout: "",
      stderr: message,
      durationMs: Date.now() - startedAt,
      toolRequirements,
    };
  }
}

function pathMatchesExtensions(pathValue: string, extensions: string[]): boolean {
  return extensions.some((ext) => pathValue.endsWith(ext));
}

function emptyFixResult(input: FixInput): FixResult {
  return {
    ok: true,
    changed: false,
    transactionId: input.transactionId,
    changedFiles: [],
    fixes: [],
    diagnostics: [],
  };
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

export function prettierFixer(args = ["prettier"]): WorkspaceFixer {
  const fileExtensions = [".js", ".jsx", ".ts", ".tsx", ".json", ".md"];
  const baseArgs = args.filter((arg) => arg !== "--check" && arg !== "--write" && arg !== ".");
  return {
    id: "external.prettier",
    canFix(input) {
      if (input.checks?.length && !input.checks.includes("external.prettier")) return false;
      return true;
    },
    async fix(input, ctx): Promise<FixResult> {
      const paths = input.paths?.filter((pathValue) => pathMatchesExtensions(pathValue, fileExtensions)) ?? [];
      const result = emptyFixResult(input);
      for (const pathValue of paths) {
        const content = await ctx.readFile(pathValue);
        if (!isString(content)) continue;
        const commandResult = await runFixCommand(ctx, {
          command: "npx",
          args: [...(baseArgs.length ? baseArgs : ["prettier"]), "--stdin-filepath", pathValue],
          stdin: content,
          timeoutMs: 60_000,
        });
        if (commandResult.toolRequirements?.length) {
          result.toolRequirements = [...(result.toolRequirements ?? []), ...commandResult.toolRequirements];
        }
        if (commandResult.exitCode !== 0) {
          result.ok = false;
          result.diagnostics.push({
            severity: "error",
            path: pathValue,
            source: "external.prettier.fix",
            message: [commandResult.stdout, commandResult.stderr].filter(Boolean).join("\n").trim() || "prettier fix failed",
          });
          continue;
        }
        if (commandResult.stdout !== content) {
          result.changed = true;
          result.changedFiles.push(pathValue);
          result.fixes.push({ path: pathValue, content: commandResult.stdout, source: "external.prettier" });
        }
      }
      result.changedFiles = [...new Set(result.changedFiles)];
      return result;
    },
  };
}

export function eslintFixer(args = ["eslint"]): WorkspaceFixer {
  const fileExtensions = [".js", ".jsx", ".ts", ".tsx"];
  const baseArgs = args.filter((arg) => arg !== "." && arg !== "--fix" && arg !== "--fix-dry-run");
  return {
    id: "external.eslint",
    canFix(input) {
      if (input.checks?.length && !input.checks.includes("external.eslint")) return false;
      return true;
    },
    async fix(input, ctx): Promise<FixResult> {
      const paths = input.paths?.filter((pathValue) => pathMatchesExtensions(pathValue, fileExtensions)) ?? [];
      const result = emptyFixResult(input);
      for (const pathValue of paths) {
        const content = await ctx.readFile(pathValue);
        if (!isString(content)) continue;
        const commandResult = await runFixCommand(ctx, {
          command: "npx",
          args: [
            ...(baseArgs.length ? baseArgs : ["eslint"]),
            "--fix-dry-run",
            "--format",
            "json",
            "--stdin",
            "--stdin-filename",
            pathValue,
          ],
          stdin: content,
          timeoutMs: 60_000,
        });
        if (commandResult.toolRequirements?.length) {
          result.toolRequirements = [...(result.toolRequirements ?? []), ...commandResult.toolRequirements];
        }
        const output = [commandResult.stdout, commandResult.stderr].filter(Boolean).join("\n").trim();
        let parsed: unknown;
        try {
          parsed = commandResult.stdout ? JSON.parse(commandResult.stdout) : [];
        } catch {
          parsed = null;
        }
        const first = Array.isArray(parsed) && isPlainObject(parsed[0]) ? parsed[0] : null;
        const fixed = first && isString(first.output) ? first.output : null;
        if (fixed && fixed !== content) {
          result.changed = true;
          result.changedFiles.push(pathValue);
          result.fixes.push({ path: pathValue, content: fixed, source: "external.eslint" });
        }
        if (commandResult.exitCode !== 0 && !fixed) {
          result.ok = false;
          result.diagnostics.push({
            severity: "error",
            path: pathValue,
            source: "external.eslint.fix",
            message: output || "eslint fix failed",
          });
        }
      }
      result.changedFiles = [...new Set(result.changedFiles)];
      return result;
    },
  };
}
