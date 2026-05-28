import type { Diagnostic } from "./common.js";
import type { PreparedTransaction } from "./edit.js";
import type { CommandProvider, CommandToolRequirement, WorkspaceProviders } from "./provider.js";

export interface FixInput {
  transactionId: string;
  paths?: string[];
  checks?: string[];
  maxPasses?: number;
}

export interface FixFileContent {
  path: string;
  content: string;
  source: string;
}

export interface FixResult {
  ok: boolean;
  changed: boolean;
  transactionId: string;
  changedFiles: string[];
  fixes: FixFileContent[];
  diagnostics: Diagnostic[];
  toolRequirements?: CommandToolRequirement[];
}

export interface WorkspaceFixContext {
  root: string;
  getTransaction(id: string): PreparedTransaction | undefined;
  readFile(path: string): Promise<string | undefined>;
  providers: WorkspaceProviders & { command: CommandProvider };
}

export interface WorkspaceFixer {
  id: string;
  canFix(input: FixInput, ctx: WorkspaceFixContext): Promise<boolean> | boolean;
  fix(input: FixInput, ctx: WorkspaceFixContext): Promise<FixResult> | FixResult;
}
