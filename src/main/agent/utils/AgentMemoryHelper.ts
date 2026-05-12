import type { ModelMessage } from 'ai'
import type { MemoryRecord } from '@shared/types'
import { AgentCodingMemoryContextHelper } from './AgentCodingMemoryContextHelper'
import { AgentCodingMemoryPersistenceHelper } from './AgentCodingMemoryPersistenceHelper'
import { AgentCodingMemoryToolFlowHelper } from './AgentCodingMemoryToolFlowHelper'
import { AgentMemoryMetadataHelper } from './AgentMemoryMetadataHelper'
import { AgentMemoryTextHelper } from './AgentMemoryTextHelper'
import type {
  BuildCodingMemoryBundleOptions,
  BuildCodingRecallContextOptions,
  BuildCodingStrategyContextOptions,
  BuildFailedVerificationRecoveryOptions,
  CodingMemoryBundle,
} from './AgentMemoryTypes'

/**
 * AgentMemoryHelper — 编码任务记忆系统的入口 Facade。
 *
 * 把零散的子模块（文本、元数据、工具流、回忆上下文、持久化）聚合成统一 API，
 * 供 AgentRunContextHelper / AgentCodingContextCoordinator 等上层使用，
 * 避免上层直接依赖各 helper 内部实现：
 *  - 文本工具（hash key / 任务键归一化 / 路径与符号 hints 抽取）：textHelper
 *  - metadata 合并与会话记忆排序：metadataHelper
 *  - 建议工具调用顺序：toolFlowHelper
 *  - 召回、策略、preflight、guardrail、失败恢复等 prompt 段：contextHelper
 *  - 持久化 bundle：persistenceHelper
 *
 * `getProjectMemoryId / getTaskMemoryId` 是 hash 派生的稳定 id，跨次启动可重现，
 * 使同一项目 / 同一任务的会话能持续追加记忆。
 */
class AgentMemoryHelper {
  constructor(
    private readonly textHelper = new AgentMemoryTextHelper(),
    private readonly metadataHelper = new AgentMemoryMetadataHelper(textHelper),
    toolFlowHelper = new AgentCodingMemoryToolFlowHelper(),
    private readonly persistenceHelper = new AgentCodingMemoryPersistenceHelper(
      textHelper,
      metadataHelper,
      toolFlowHelper,
    ),
    private readonly contextHelper = new AgentCodingMemoryContextHelper(
      textHelper,
      metadataHelper,
      toolFlowHelper,
    ),
  ) {}

  buildCodingMemoryBundle(options: BuildCodingMemoryBundleOptions): CodingMemoryBundle | null {
    return this.persistenceHelper.buildCodingMemoryBundle(options)
  }

  buildCodingRecallContext(options: BuildCodingRecallContextOptions): string | null {
    return this.contextHelper.buildCodingRecallContext(options)
  }

  buildCodingStrategyContext(options: BuildCodingStrategyContextOptions): string | null {
    return this.contextHelper.buildCodingStrategyContext(options)
  }

  buildCodingPreflightReminder(options: BuildCodingStrategyContextOptions): string | null {
    return this.contextHelper.buildCodingPreflightReminder(options)
  }

  buildInitialCodingStrategyReminder(options: BuildCodingStrategyContextOptions): string | null {
    return this.contextHelper.buildInitialCodingStrategyReminder(options)
  }

  buildCodingExecutionGuardrail(options: BuildCodingStrategyContextOptions): string | null {
    return this.contextHelper.buildCodingExecutionGuardrail(options)
  }

  buildStalledCodingRecoveryReminder(options: BuildCodingStrategyContextOptions): string | null {
    return this.contextHelper.buildStalledCodingRecoveryReminder(options)
  }

  buildFailedVerificationRecoveryReminder(
    options: BuildFailedVerificationRecoveryOptions,
  ): string | null {
    return this.contextHelper.buildFailedVerificationRecoveryReminder(options)
  }

  getProjectMemoryId(workspaceRoot: string): string {
    return `project:${this.textHelper.hashKey(workspaceRoot)}`
  }

  getTaskMemoryId(initialMessages: ModelMessage[], workspaceRoot: string): string | null {
    const userTask = this.textHelper.extractLatestUserText(initialMessages)
    if (!userTask) {
      return null
    }

    return `task:${this.textHelper.hashKey(`${workspaceRoot}\n${this.textHelper.normalizeTaskKey(userTask)}`)}`
  }

  getTaskKey(task: string): string {
    return this.textHelper.getTaskKey(task)
  }

  getTaskPathHints(messages: ModelMessage[]): string[] {
    return this.textHelper.getTaskPathHints(messages)
  }

  getTaskSymbolHints(messages: ModelMessage[]): string[] {
    return this.textHelper.getTaskSymbolHints(messages)
  }

  rankSessionMemories(
    memories: MemoryRecord[],
    taskPathHints: string[],
    currentPaths: string[],
    structuralPaths: string[] = [],
    symbolHints: string[] = [],
  ): MemoryRecord[] {
    return this.metadataHelper.rankSessionMemories(
      memories,
      taskPathHints,
      currentPaths,
      structuralPaths,
      symbolHints,
    )
  }

  buildRecallQuery(messages: ModelMessage[], workspaceRoot: string): string {
    return this.textHelper.buildRecallQuery(messages, workspaceRoot)
  }
}

export type {
  BuildCodingMemoryBundleOptions,
  BuildCodingRecallContextOptions,
  BuildCodingStrategyContextOptions,
  CodingContextOptions,
  CodingMemoryBundle,
} from './AgentMemoryTypes'
export { AgentMemoryHelper }
