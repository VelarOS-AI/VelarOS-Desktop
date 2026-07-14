/**
 * 应用运行时阈值、持久化文件名与版本等默认值（单源）。
 * 业务实现须从此读取，避免在各模块重复散落字面量。
 */
export const AppRuntimeConfig = {
  activeContext: {
    storage: {
      fileName: 'active-context-v1.json',
      schemaVersion: 1,
    },
    governance: {
      staleAfterMs: 7 * 24 * 60 * 60 * 1000,
      completedArchiveAfterMs: 24 * 60 * 60 * 1000,
      maxActiveArtifacts: 8,
      ignoreTtlMs: 24 * 60 * 60 * 1000,
      maxDecisionRecords: 24,
    },
  },
} as const
