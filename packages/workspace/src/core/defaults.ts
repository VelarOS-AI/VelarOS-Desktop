import type { CorePolicy } from "../types/policy.js";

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
