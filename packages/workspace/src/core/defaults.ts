import { createRequire } from "node:module";

import type { CorePolicy } from "../types/policy.js";

const requireWorkspacePackageJson = createRequire(import.meta.url);
const workspacePackageJson = requireWorkspacePackageJson("../../package.json") as { version?: string };

export const WORKSPACE_PACKAGE_VERSION = workspacePackageJson.version ?? "0.0.0";

/** 保守默认值：有界读取、revision 防护、事务范围限制，并且不隐式要求审批。 */
export const DEFAULT_CORE_POLICY: CorePolicy = {
  allowFullFileRewrite: false,
  requireBaseRevision: true,
  requireUniqueTarget: true,
  maxFileSizeToReadBytes: 5 * 1024 * 1024,
  maxSearchFileSizeBytes: 1024 * 1024,
  enableRipgrepSearch: true,
  ripgrepTimeoutMs: 120_000,
  maxChangedFilesPerTransaction: 10,
  maxChangedLinesPerFile: 300,
  maxChangedLinesPerTransaction: 800,
  maxConcurrentBatchTasks: 8,
  readDeny: [],
  writeDeny: [],
  protectedFiles: [],
  generatedFiles: ["**/*.generated.*", "**/*.gen.*", "**/generated/**"],
  approval: {
    requireForDeleteFile: false,
    requireForRenameFile: false,
    requireForHighRiskPatch: false,
    requireForProtectedFile: false,
  },
};
