import type { ModelMessage } from 'ai'

import type { MemoryRecord } from '@velaros/core/types'

import { CodingMemoryContext } from './context'
import { MemoryMetadata } from './metadata'
import { MemoryText } from './text'
import { CodingMemoryToolFlow } from './tool-flow'
import type {
  BuildCodingRecallContextOptions,
  BuildCodingStrategyContextOptions,
  BuildFailedVerificationRecoveryOptions,
} from './types'

/**
 * 智能体记忆：编码任务记忆系统的入口门面。
 *
 * 把零散的子模块（文本、元数据、工具流、回忆上下文、持久化）聚合成统一接口，
 * 供运行上下文辅助器和编码上下文协调器等上层使用，
 * 避免上层直接依赖各辅助器内部实现：
 *  - 文本工具（哈希键、任务键归一化、路径与符号提示抽取）：文本辅助器
 *  - 元数据合并与会话记忆排序：元数据辅助器
 *  - 建议工具调用顺序：工具流辅助器
 *  - 召回、策略、预检、护栏、失败恢复等提示段：上下文辅助器
 *
 * `getProjectMemoryId / getTaskMemoryId` 是 hash 派生的稳定 id，跨次启动可重现，
 * 使同一项目 / 同一任务的会话能持续追加记忆。
 */
class AgentMemory {
  constructor(
    private readonly textHelper = new MemoryText(),
    private readonly metadataHelper = new MemoryMetadata(textHelper),
    toolFlowHelper = new CodingMemoryToolFlow(),
    private readonly contextHelper = new CodingMemoryContext(
      textHelper,
      metadataHelper,
      toolFlowHelper
    )
  ) {}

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
  BuildCodingRecallContextOptions,
  BuildCodingStrategyContextOptions,
  CodingContextOptions,
} from './types'
export { AgentMemory }
export { AgentMemory as AgentMemoryHelper }
