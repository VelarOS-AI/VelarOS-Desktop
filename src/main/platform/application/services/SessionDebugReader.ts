import { isEmpty, isPositiveNumber, Log, optionalWhen } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import {
  projectExecutionSpanDebug,
  readPromptAuditFile,
  readSpanLedgerFile,
  type ExecutionSpanDebugProjection,
  type PromptAuditRecord,
} from '@velaros-ai/agent'
import type { SessionSpanDebug } from '../../domain/types/InspectionTypes'

/** 现有执行账本的只读诊断端口。 */
interface SessionDebugReaderApi {
  read(
    sessionId: string,
    options: { full: boolean; limit?: number }
  ): Promise<Nullable<SessionSpanDebug>>
}

export class SessionDebugReader implements SessionDebugReaderApi {
  private readonly log = Log.tag('SessionDebugReader')
  constructor(private readonly paths: { spans(id: string): string; prompts(id: string): string }) {}

  /**
   * 读取并投影本会话的执行账本。
   * 账本不存在或为空时返回 null；损坏会记录诊断并返回 null。
   */
  public async read(
    sessionId: string,
    options: { full: boolean; limit?: number }
  ): Promise<Nullable<ExecutionSpanDebugProjection & { truncatedTail: boolean }>> {
    try {
      const ledgerPath = this.paths.spans(sessionId)
      const read = await readSpanLedgerFile(ledgerPath)
      if (isEmpty(read.spans)) return null
      // 完整调试附带提示词审计，独立读取失败会记录诊断。
      const promptAudit = options.full ? await this.loadPromptAuditRecords(sessionId) : []
      const projection = projectExecutionSpanDebug(read.spans, {
        full: options.full,
        promptAudit,
        limit: optionalWhen(isPositiveNumber, options.limit),
      })
      return { ...projection, truncatedTail: read.truncatedTail }
    } catch (error) {
      this.log.warn('execution span debug projection failed', {
        sessionId,
        error: AppError.getMessage(error),
      })
      return null
    }
  }

  /**
   * 读取完整调试使用的提示词审计记录；文件缺失或损坏返回空数组
   * （best-effort——审计侧信道异常绝不影响 span 投影或 get_debug）。
   */
  private async loadPromptAuditRecords(sessionId: string): Promise<PromptAuditRecord[]> {
    try {
      const path = this.paths.prompts(sessionId)
      const read = await readPromptAuditFile(path)
      return read.records
    } catch (error) {
      this.log.warn('prompt audit read failed; omitting from debug', {
        sessionId,
        error: AppError.getMessage(error),
      })
      return []
    }
  }
}
