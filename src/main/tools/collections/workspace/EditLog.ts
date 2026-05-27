/**
 * P1-B：get_session_edit_log
 *
 * 列出本 agent run（当前会话）内所有通过工作区编辑工具写入的文件变更记录。
 * 包含工具名、路径、created 标志、新增/删除行数和 changeId，
 * 让模型不需要重新 read 文件就能确认"自己刚才到底改了什么"。
 */
import { z } from 'zod'

import {
  structureToolDescriptionForModel as toolDescription,
} from '../../ToolDescription'

import type { VelaTool } from './Types'

const getSessionEditLog: VelaTool<{ limit?: number }> = {
  description: toolDescription({
    categoryId: 'workspace-inspect',
    description:
      '列出本 agent run 内所有工作区文件变更记录（路径、工具名、+/- 行数、changeId）。' +
      '用于在完成编辑后快速确认"改了什么"，省去再次全文读取文件的验证轮次。' +
      '只包含通过编辑工具写入且成功记录了 fileChanges 的条目。',
  }),
  schema: z.object({
    limit: z
      .number()
      .int()
      .min(1)
      .max(60)
      .optional()
      .describe('最多返回多少条记录，默认返回全部（上限 60）'),
  }),
  permissions: [],
  capabilities: {
    effectKind: 'transaction_inspect',
    readScopes: ['workspace'],
    workspace: { mutation: 'transaction-inspect' },
    canReadArbitrarySource: false,
    concurrency: 'safe',
    phaseHints: ['Mutate', 'Verify'],
    reason: 'session edit log inspection',
  },
  isConcurrencySafe: () => true,
  execute: async ({ limit }, ctx) => {
    const all = ctx.codingSession.getRecentFileChanges?.() ?? []
    const entries = limit ? all.slice(-limit) : all

    if (entries.length === 0) {
      return {
        count: 0,
        entries: [],
        message: '本次 agent run 内尚未记录到任何文件变更。',
      }
    }

    return {
      count: entries.length,
      entries: entries.map((e) => ({
        tool: e.toolName,
        path: e.path,
        created: e.created,
        added: e.added,
        removed: e.removed,
        changeId: e.changeId,
      })),
    }
  },
}

const codingSessionEditLogTools = {
  get_session_edit_log: getSessionEditLog,
}

export { codingSessionEditLogTools }
