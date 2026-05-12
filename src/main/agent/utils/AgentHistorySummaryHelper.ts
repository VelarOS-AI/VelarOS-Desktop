import type { ModelMessage, ToolCallPart, ToolResultPart } from 'ai'
import { AgentHistoryMessageHelper } from './AgentHistoryMessageHelper'
import { AgentHistorySummaryHighlightHelper } from './AgentHistorySummaryHighlightHelper'
import {
  AgentHistorySummarySections,
  type SummarySections,
} from './AgentHistorySummarySections'

interface AgentHistoryTurn {
  messages: ModelMessage[]
}

/**
 * AgentHistorySummaryHelper — 历史压缩摘要构造器。
 *
 * 当 AgentHistoryHelper 决定丢弃较老的 turn 时，使用本 helper 把这些被丢弃的内容
 * 折叠成一段“compaction summary system message”，注入 history 头部供后续模型读取。
 *
 * 摘要按 sections 组织（goal / decisions / files / verification / followups 等），
 * 多次压缩会把旧 sections 与新 sections 合并去重，保证关键信息在多轮压缩中不丢失。
 *
 * 拆分到 highlightHelper / sectionHelper 是因为：
 *  - highlight：从单条消息中抽取“决策、失败、文件、模块”等结构化片段；
 *  - section：负责跨轮合并、按字符 / 条数限额渲染最终 Markdown 文本。
 */
class AgentHistorySummaryHelper {
  private readonly maxSummaryLength = 220
  private readonly maxToolPreviewLength = 180
  private readonly sectionHelper: AgentHistorySummarySections

  constructor(
    private readonly messageHelper = new AgentHistoryMessageHelper(),
    private readonly highlightHelper = new AgentHistorySummaryHighlightHelper(messageHelper),
  ) {
    this.sectionHelper = new AgentHistorySummarySections(messageHelper, highlightHelper)
  }

  buildCompactionSummary(
    existingSummarySections: SummarySections,
    olderTurns: AgentHistoryTurn[],
  ): string | null {
    const sections = this.sectionHelper.cloneSummarySections(existingSummarySections)
    let shouldCaptureGoal = sections.goal.length === 0
    olderTurns.forEach((turn) => {
      const turnSections = this.summarizeTurnSections(turn, shouldCaptureGoal)
      this.sectionHelper.mergeSummarySections(sections, turnSections)
      if (turnSections.goal.length) {
        shouldCaptureGoal = false
      }
    })

    return this.sectionHelper.buildCompactionSummaryText(sections)
  }

  extractExistingCompactionSummarySections(history: ModelMessage[]): SummarySections {
    const sections = this.sectionHelper.createEmptySummarySections()

    history.forEach((message) => {
      const summary = this.sectionHelper.extractCompactionSummaryText(message)
      if (!summary) {
        return
      }

      this.sectionHelper.mergeSummarySections(
        sections,
        this.sectionHelper.parseCompactionSummary(summary),
      )
    })

    return sections
  }

  hasSummarySections(sections: SummarySections): boolean {
    return this.sectionHelper.hasSummarySections(sections)
  }

  isCompactionSummaryMessage(message: ModelMessage): boolean {
    return !!this.sectionHelper.extractCompactionSummaryText(message)
  }

  previewText(text: string, maxLength = this.maxSummaryLength): string | null {
    return this.messageHelper.previewText(text, maxLength)
  }

  private summarizeTurnSections(turn: AgentHistoryTurn, includeGoal: boolean): SummarySections {
    const sections = this.sectionHelper.createEmptySummarySections()
    const userPreviews = this.collectTurnMessagePreviews(turn, 'user')
    const assistantPreviews = this.collectTurnMessagePreviews(turn, 'assistant')
    const toolResultPreviews = this.collectTurnToolResultPreviews(turn)
    const userPreview = userPreviews[0] ?? null
    const assistantPreview = assistantPreviews.at(-1) ?? null
    const toolResultPreview = toolResultPreviews.at(-1) ?? null
    const toolNames = this.getTurnToolNames(turn)
    const allTextSources = [...userPreviews, ...assistantPreviews, ...toolResultPreviews]

    if (includeGoal) {
      const goalPreview = userPreview ?? assistantPreview
      if (goalPreview) {
        this.sectionHelper.addSummaryItem(sections, 'goal', goalPreview)
      }
    }

    this.highlightHelper.extractDecisionHighlights(assistantPreviews).forEach((item) => {
      this.sectionHelper.addSummaryItem(sections, 'decisions', item)
    })
    this.highlightHelper.extractFileHighlights(allTextSources).forEach((item) => {
      this.sectionHelper.addSummaryItem(sections, 'files', item)
    })
    this.highlightHelper.extractOpenIssueHighlights(allTextSources).forEach((item) => {
      this.sectionHelper.addSummaryItem(sections, 'openIssues', item)
    })
    this.highlightHelper
      .extractVerificationHighlights([...assistantPreviews, ...toolResultPreviews])
      .forEach((item) => {
        this.sectionHelper.addSummaryItem(sections, 'verification', item)
      })

    const progress = this.buildTurnProgressHighlight(
      userPreview,
      assistantPreview,
      toolResultPreview,
      toolNames,
    )
    if (progress) {
      this.sectionHelper.addSummaryItem(sections, 'progress', progress)
    }

    return sections
  }

  private buildTurnProgressHighlight(
    userPreview: string | null,
    assistantPreview: string | null,
    toolResultPreview: string | null,
    toolNames: string[],
  ): string | null {
    const segments: string[] = []
    if (userPreview) {
      segments.push(`用户：${userPreview}`)
    } else if (assistantPreview) {
      segments.push(`状态：${assistantPreview}`)
    }

    if (toolNames.length) {
      segments.push(`工具：${toolNames.join(', ')}`)
    }

    const outcomePreview = assistantPreview || toolResultPreview
    if (outcomePreview) {
      const outcomeLabel = userPreview ? '结果' : '细节'
      const hasDuplicateOutcome = segments.some((segment) => segment.includes(outcomePreview))
      if (!hasDuplicateOutcome) {
        segments.push(`${outcomeLabel}：${outcomePreview}`)
      }
    }

    return segments.length
      ? this.previewText(segments.join(' | '), this.maxSummaryLength + 80)
      : null
  }

  private collectTurnMessagePreviews(
    turn: AgentHistoryTurn,
    role: Extract<ModelMessage['role'], 'assistant' | 'user'>,
  ): string[] {
    return turn.messages
      .filter((message) =>
        message.role === role && (role !== 'assistant' || !this.isCompactionSummaryMessage(message))
      )
      .map((message) =>
        this.previewText(
          this.messageHelper.extractTextContent(message),
          this.maxSummaryLength + 120,
        )
      )
      .filter((preview): preview is string => !!preview)
  }

  private getTurnToolNames(turn: AgentHistoryTurn): string[] {
    const toolNames: string[] = []
    const seen = new Set<string>()

    turn.messages.forEach((message) => {
      if (message.role === 'assistant' && Array.isArray(message.content)) {
        message.content
          .filter((part): part is ToolCallPart => this.messageHelper.isToolCallPart(part))
          .forEach((part) => {
            if (!seen.has(part.toolName)) {
              seen.add(part.toolName)
              toolNames.push(part.toolName)
            }
          })
      }

      if (message.role === 'tool' && Array.isArray(message.content)) {
        message.content
          .filter((part): part is ToolResultPart => this.messageHelper.isToolResultPart(part))
          .forEach((part) => {
            if (!seen.has(part.toolName)) {
              seen.add(part.toolName)
              toolNames.push(part.toolName)
            }
          })
      }
    })

    return toolNames
  }

  private collectTurnToolResultPreviews(turn: AgentHistoryTurn): string[] {
    const previews: string[] = []

    for (let messageIndex = turn.messages.length - 1; messageIndex >= 0; messageIndex -= 1) {
      const message = turn.messages[messageIndex]
      if (message.role !== 'tool' || !Array.isArray(message.content)) {
        continue
      }

      for (let partIndex = message.content.length - 1; partIndex >= 0; partIndex -= 1) {
        const part = message.content[partIndex]
        if (!this.messageHelper.isToolResultPart(part)) {
          continue
        }

        const outputPreview = this.messageHelper.previewUnknown(
          part.output,
          this.maxToolPreviewLength,
        )
        if (outputPreview) {
          previews.push(`${part.toolName}: ${outputPreview}`)
        }
      }
    }

    return previews
  }
}

export { AgentHistorySummaryHelper }
export type { AgentHistoryTurn, SummarySections }
