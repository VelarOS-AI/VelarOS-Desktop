import type { ModelMessage } from 'ai'

import type { MemoryRecord, MemoryUpsertInput } from '@velaros/core/types'

import { CodingMemoryContext } from './context'
import { MemoryMetadata } from './metadata'
import { CodingMemoryPersistence } from './persistence'
import { MemoryText } from './text'
import { CodingMemoryToolFlow } from './tool-flow'
import type {
  BuildCodingMemoryBundleOptions,
  BuildCodingRecallContextOptions,
  BuildCodingStrategyContextOptions,
  BuildFailedVerificationRecoveryOptions,
  CodingMemoryBundle,
} from './types'

/**
 * AgentMemory — 编码任务记忆系统的入口 Facade。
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
class AgentMemory {
  constructor(
    private readonly textHelper = new MemoryText(),
    private readonly metadataHelper = new MemoryMetadata(textHelper),
    toolFlowHelper = new CodingMemoryToolFlow(),
    private readonly persistenceHelper = new CodingMemoryPersistence(
      textHelper,
      metadataHelper,
      toolFlowHelper
    ),
    private readonly contextHelper = new CodingMemoryContext(
      textHelper,
      metadataHelper,
      toolFlowHelper
    )
  ) {}

  public buildCodingMemoryBundle(
    options: BuildCodingMemoryBundleOptions
  ): Nullable<CodingMemoryBundle> {
    return this.persistenceHelper.buildCodingMemoryBundle(options)
  }

  public buildCodingReviewCandidate(
    options: BuildCodingMemoryBundleOptions
  ): Nullable<MemoryUpsertInput> {
    return this.persistenceHelper.buildCodingReviewCandidate(options)
  }

  public buildCodingRecallContext(options: BuildCodingRecallContextOptions): Nullable<string> {
    return this.contextHelper.buildCodingRecallContext(options)
  }

  public buildCodingStrategyContext(options: BuildCodingStrategyContextOptions): Nullable<string> {
    return this.contextHelper.buildCodingStrategyContext(options)
  }

  public buildCodingPreflightReminder(
    options: BuildCodingStrategyContextOptions
  ): Nullable<string> {
    return this.contextHelper.buildCodingPreflightReminder(options)
  }

  public buildInitialCodingStrategyReminder(
    options: BuildCodingStrategyContextOptions
  ): Nullable<string> {
    return this.contextHelper.buildInitialCodingStrategyReminder(options)
  }

  public buildCodingExecutionGuardrail(
    options: BuildCodingStrategyContextOptions
  ): Nullable<string> {
    return this.contextHelper.buildCodingExecutionGuardrail(options)
  }

  public buildStalledCodingRecoveryReminder(
    options: BuildCodingStrategyContextOptions
  ): Nullable<string> {
    return this.contextHelper.buildStalledCodingRecoveryReminder(options)
  }

  public buildFailedVerificationRecoveryReminder(
    options: BuildFailedVerificationRecoveryOptions
  ): Nullable<string> {
    return this.contextHelper.buildFailedVerificationRecoveryReminder(options)
  }

  public getProjectMemoryId(workspaceRoot: string): string {
    return `project:${this.textHelper.hashKey(workspaceRoot)}`
  }

  public getTaskMemoryId(initialMessages: ModelMessage[], workspaceRoot: string): Nullable<string> {
    const userTask = this.textHelper.extractLatestUserText(initialMessages)
    if (!userTask) {
      return null
    }

    return `task:${this.textHelper.hashKey(`${workspaceRoot}\n${this.textHelper.normalizeTaskKey(userTask)}`)}`
  }

  public getTaskKey(task: string): string {
    return this.textHelper.getTaskKey(task)
  }

  public getTaskPathHints(messages: ModelMessage[]): string[] {
    return this.textHelper.getTaskPathHints(messages)
  }

  public getTaskSymbolHints(messages: ModelMessage[]): string[] {
    return this.textHelper.getTaskSymbolHints(messages)
  }

  public rankSessionMemories<TMemory extends MemoryRecord>(
    memories: TMemory[],
    taskPathHints: string[],
    currentPaths: string[],
    structuralPaths: string[] = [],
    symbolHints: string[] = []
  ): TMemory[] {
    return this.metadataHelper.rankSessionMemories(
      memories,
      taskPathHints,
      currentPaths,
      structuralPaths,
      symbolHints
    )
  }

  public buildRecallQuery(messages: ModelMessage[], workspaceRoot: string): string {
    return this.textHelper.buildRecallQuery(messages, workspaceRoot)
  }
}

export type {
  BuildCodingMemoryBundleOptions,
  BuildCodingRecallContextOptions,
  BuildCodingStrategyContextOptions,
  CodingContextOptions,
  CodingMemoryBundle,
  CodingMemoryCandidateReviewReason,
} from './types'
export { AgentMemory }
export { AgentMemory as AgentMemoryHelper }
