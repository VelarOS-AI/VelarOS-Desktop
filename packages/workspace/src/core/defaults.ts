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
  readDeny: [".git/**", "node_modules/**", "dist/**", "coverage/**"],
  writeDeny: [".git/**", "node_modules/**", "dist/**", "coverage/**", ".env", ".env.*"],
  protectedFiles: [".env", ".env.*", "**/secrets/**"],
  generatedFiles: ["**/*.generated.*", "**/*.gen.*", "**/generated/**"],
  approval: {
    requireForDeleteFile: true,
    requireForRenameFile: true,
    requireForHighRiskPatch: true,
    requireForProtectedFile: true,
  },
};
