import type { TrustLabel } from "./common.js";
import type { ApprovalProvider,PolicyProvider } from "./policy.js";

export interface FileFilterProvider {
  shouldInclude(input: FileFilterInput): Promise<boolean> | boolean;
}

export interface FileFilterInput {
  path: string;
  action: "read" | "write" | "search" | "observe";
}

export interface SecretRedactionProvider {
  redact(input: RedactionInput): Promise<RedactionResult> | RedactionResult;
}

export interface RedactionInput {
  path?: string;
  content: string;
  trust?: TrustLabel;
}

export interface RedactionResult {
  content: string;
  redacted: boolean;
  markers?: string[];
}

export interface ContextProvider {
  buildEvidence?(input: unknown): Promise<unknown> | unknown;
  sanitize?(input: unknown): Promise<unknown> | unknown;
}

export interface LoggerProvider {
  debug?(message: string, data?: unknown): void;
  info?(message: string, data?: unknown): void;
  warn?(message: string, data?: unknown): void;
  error?(message: string, data?: unknown): void;
}


export interface CommandProvider {
  run(input: CommandRunInput): Promise<CommandRunResult> | CommandRunResult;
}

export type CommandToolRequirementKind = "missing-command";

export interface CommandToolRequirement {
  kind: CommandToolRequirementKind;
  command: string;
  reason?: string;
  sourceCommand?: string;
}

export interface CommandRunInput {
  command: string;
  args?: string[];
  cwd?: string;
  timeoutMs?: number;
  env?: Record<string, string | undefined>;
  stdin?: string;
}

export interface CommandRunResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  durationMs?: number;
  toolRequirements?: CommandToolRequirement[];
}

export interface TelemetryProvider {
  emit?(event: { name: string; properties?: Record<string, unknown>; timestamp?: number }): void | Promise<void>;
}

export interface SandboxProvider {
  create?(input: { root: string; reason?: string }): Promise<{ root: string; dispose?: () => Promise<void> | void }> | { root: string; dispose?: () => Promise<void> | void };
}

export interface WorkspaceProviders {
  policy?: PolicyProvider;
  approval?: ApprovalProvider;
  fileFilter?: FileFilterProvider;
  secretRedaction?: SecretRedactionProvider;
  context?: ContextProvider;
  logger?: LoggerProvider;
  command?: CommandProvider;
  telemetry?: TelemetryProvider;
  sandbox?: SandboxProvider;
}
