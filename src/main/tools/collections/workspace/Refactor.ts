/**
 * 工作区级重构工具：跨文件搜索替换、符号重命名和文件移动。
 *
 * 所有文件变更都使用工作区内核事务模型：
 * 先在内存中收集全部文件改动，再统一准备编辑并统一应用编辑。
 * 这样整次操作只有一次用户审批和一个回滚点。
 */
import nodePath from 'node:path'

import type { ToolCapabilitySchema } from '@velaros/core/types'


export const NonTransactionalWorkspaceWriteCapability = {
  effectKind: 'write',
  readScopes: ['workspace'],
  writeScopes: ['workspace'],
  filesystem: { read: 'workspace', write: 'workspace' },
  workspace: {
    requiresActiveProject: true,
    requiresWorkspaceSwitchForExternalCwd: true,
    mutation: 'non-transactional',
    arbitraryRead: true,
  },
  concurrency: 'unsafe',
  phaseHints: [],
  reason: 'legacy non-transactional workspace refactor wrapper',
} satisfies ToolCapabilitySchema

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

export function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function toRelativeImportPath(targetAbs: string, fromDir: string): string {
  const rel = nodePath.relative(fromDir, targetAbs)
  return rel.startsWith('.') ? rel : `./${rel}`
}
