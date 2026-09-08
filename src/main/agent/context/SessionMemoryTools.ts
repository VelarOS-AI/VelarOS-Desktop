import { userFacingError } from '@shared/errors/UserFacingError'
import { requireMemoryBackendVerb } from '@mods/memory/main/BackendVerbs'
import type { MemoryDomain } from '@velaros-ai/memory'
import type { MemoryStoreBackend } from '@velaros-ai/memory/backend'

import type { ToolContext } from '../../tools/ToolTypes'

/** 会话偏好统一约束自动记忆与显式记忆工具。 */
export function createSessionMemoryToolApi(deps: {
  memoryDomainService: MemoryDomain
  memoryStoreBackend: MemoryStoreBackend
  isReadAllowed: () => boolean
  isWriteAllowed: () => boolean
  abortSignal?: AbortSignal
}): ToolContext['memory'] {
  const assertAccess = (operation: 'read' | 'write'): void => {
    deps.abortSignal?.throwIfAborted()
    if (!(operation === 'read' ? deps.isReadAllowed() : deps.isWriteAllowed()))
      throw userFacingError(
        'PERMISSION',
        operation === 'read'
          ? '本任务已暂停使用已有记忆。请在会话设置中恢复后重试。'
          : '本任务已暂停保存记忆。请在会话设置中恢复后重试。',
        {
          key:
            operation === 'read'
              ? 'errors.taskLifecycle.memoryReadPaused'
              : 'errors.taskLifecycle.memoryWritePaused',
        }
      )
  }
  const read = async <T>(operation: () => T | Promise<T>): Promise<T> => {
    assertAccess('read')
    const result = await operation()
    // 后端读取期间发生暂停或停止时，迟到内容同样不能交付给模型。
    assertAccess('read')
    return result
  }
  return {
    // 后端自述是工具分档措辞与返回字段的唯一依据（见 Memory.tool.ts）：工具契约本身后端无关，
    // 但「这条记忆现在就能召回还是要等整理」必须按真实后端回答，不能对所有后端说树档的话。
    describeBackend: () => ({
      id: deps.memoryStoreBackend.descriptor.id,
      verbs: deps.memoryStoreBackend.descriptor.verbs,
    }),
    // 工具只入队记忆，不在调用内同步触发整理：整理交给后台调度器（受「后台记忆生长」开关
    // 门控）和下一次会话采集的批量续跑，避免 memory:save 绕过开关并阻塞工具调用。
    // 走 captureBatch 而不是 capture，正是为了带上 `consolidate: false`——窄端口只在批量
    // 动词上暴露这个选项，单条 capture 会落回后端默认（树档默认即时整理）。
    captureEvidence: async (input) => {
      assertAccess('write')
      const batch = await deps.memoryStoreBackend.captureBatch([input], { consolidate: false })
      const evidence = batch.evidence[0]
      if (!evidence)
        throw userFacingError('INTERNAL', '记忆写入未返回证据记录。', {
          key: 'errors.taskLifecycle.memoryWriteFailed',
        })
      return { evidence, inserted: batch.insertedCount > 0 }
    },
    recall: (query, options) => read(() => deps.memoryStoreBackend.recall(query, options)),
    getMemory: (memoryId) => read(() => deps.memoryStoreBackend.getItem(memoryId)),
    getTreeState: () => read(() => deps.memoryDomainService.getTreeState()),
    getTreeStateAtVersion: (version) =>
      read(() => deps.memoryDomainService.getTreeStateAtVersion(version)),
    verifyTreeIntegrity: () => read(() => deps.memoryDomainService.verifyTreeIntegrity()),
    getDiagnostics: () => read(() => deps.memoryDomainService.getDiagnostics()),
    runDream: (options) => {
      assertAccess('write')
      return read(() => deps.memoryDomainService.runDream(options))
    },
    archiveMemory: (memoryId) => {
      deps.abortSignal?.throwIfAborted()
      return requireMemoryBackendVerb(
        deps.memoryStoreBackend,
        'archive',
        (backend) => backend.archive
      )(memoryId)
    },
    // govern 走**后端**而不是树领域：默认文件后端没有证据可用性状态机，直连树领域等于对着
    // 一个没在跑的库写状态——调用方看到「成功」，用户的记忆一条也没被排除。
    setEvidenceEligibility: (evidenceId, state) => {
      deps.abortSignal?.throwIfAborted()
      return requireMemoryBackendVerb(
        deps.memoryStoreBackend,
        'govern',
        (backend) => backend.governEvidenceEligibility
      )(evidenceId, state)
    },
    setSessionEvidenceEligibility: (governedSessionId, state) => {
      deps.abortSignal?.throwIfAborted()
      return requireMemoryBackendVerb(
        deps.memoryStoreBackend,
        'govern',
        (backend) => backend.governSourceEligibility
      )(governedSessionId, state)
    },
  } satisfies ToolContext['memory']
}
