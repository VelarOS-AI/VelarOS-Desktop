import type { ModelMessage, ToolCallPart, ToolResultPart } from 'ai'
import {
  ContextUsageCompactionPercent,
  ContextUsageHighWatermarkPercent,
  estimateContextUsage,
  type ContextUsageEstimate,
  type EstimateContextUsageOptions,
} from '@shared/utils/contextUsage'
import {
  isReplayUnsafeAssistantMessage,
  sanitizeModelHistoryForProvider,
  sanitizeModelMessageForProvider,
} from './modelHistorySanitization'

const COMPACTION_PREFIX = '[自动压缩的早期上下文]'
const LEGACY_COMPACTION_PREFIX = '[Auto-Compacted Earlier Context]'
const COMPACTION_INSTRUCTION =
  '更早的对话已被压缩。请将下面的摘要视为被移除轮次的权威上下文。'
const LEGACY_COMPACTION_INSTRUCTION =
  'Earlier conversation was compacted. Use the notes below as authoritative context for removed turns.'

interface HistorySanitizationResult {
  history: ModelMessage[]
  removedMessages: number
  changedMessages: number
}

interface HistoryCompactionResult {
  compacted: boolean
  history: ModelMessage[]
  estimatedBefore: ContextUsageEstimate
  estimatedAfter: ContextUsageEstimate
  removedMessages: number
  passes: number
  keptRecentTurns: number
  targetPercent: number
}

interface HistoryTurn {
  messages: ModelMessage[]
}

interface HistoryCompactionCandidate {
  history: ModelMessage[]
  estimatedAfter: ContextUsageEstimate
  keptRecentTurns: number
}

type SummarySectionKey =
  | 'goal'
  | 'decisions'
  | 'files'
  | 'openIssues'
  | 'verification'
  | 'progress'

type SummarySections = Record<SummarySectionKey, string[]>

const SummarySectionOrder: SummarySectionKey[] = [
  'goal',
  'decisions',
  'files',
  'openIssues',
  'verification',
  'progress',
]

const SummarySectionLabels: Record<SummarySectionKey, string> = {
  goal: '目标',
  decisions: '决策',
  files: '文件 / 模块',
  openIssues: '未决问题',
  verification: '验证',
  progress: '进展',
}

const LegacySummarySectionLabels: Record<SummarySectionKey, string> = {
  goal: 'Goal',
  decisions: 'Decisions',
  files: 'Files / Modules',
  openIssues: 'Open Issues',
  verification: 'Verification',
  progress: 'Progress',
}

const SummarySectionMaxItems: Record<SummarySectionKey, number> = {
  goal: 2,
  decisions: 3,
  files: 4,
  openIssues: 3,
  verification: 3,
  progress: 2,
}

const SummarySectionLineLengths: Record<SummarySectionKey, number> = {
  goal: 320,
  decisions: 320,
  files: 280,
  openIssues: 300,
  verification: 300,
  progress: 320,
}

const SummarySectionItemLengths: Record<SummarySectionKey, number> = {
  goal: 220,
  decisions: 180,
  files: 120,
  openIssues: 180,
  verification: 180,
  progress: 220,
}

const FilePathPattern =
  /\b[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*\.(?:ts|tsx|js|jsx|mjs|cjs|json|md|css|scss|html|toml|yaml|yml|sql|py|rb|go|rs|java|kt|swift|sh)\b/g

const ModuleNamePattern =
  /\b[A-Za-z][A-Za-z0-9]+(?:Helper|Service|Store|Loop|Coordinator|Tracker|State|Schema|Context|Manager|Broker|Runtime)\b/g

class AgentHistoryHelper {
  private readonly highWatermarkPercent = ContextUsageHighWatermarkPercent
  private readonly compactionPercent = ContextUsageCompactionPercent
  private readonly minRecentTurnsToKeep = 1
  private readonly maxCompactionPasses = 6
  private readonly maxSummaryLines = 12
  private readonly maxSummaryLength = 220
  private readonly maxSummaryCharacters = 3_200
  private readonly maxToolPreviewLength = 180

  estimateContextUsage(
    model: string,
    systemPrompt: string,
    history: ModelMessage[],
    options: EstimateContextUsageOptions = {},
  ): ContextUsageEstimate {
    return estimateContextUsage(model, systemPrompt, history, options)
  }

  getHighWatermarkPercent(): number {
    return this.highWatermarkPercent
  }

  getCompactionTargetPercent(): number {
    return Math.max(
      Math.min(this.highWatermarkPercent, this.compactionPercent - 5),
      1,
    )
  }

  sanitizeHistory(history: ModelMessage[]): HistorySanitizationResult {
    const sanitized: ModelMessage[] = []
    let removedMessages = 0
    let changedMessages = 0
    let stableLength = 0
    const pushSanitized = (message: ModelMessage): void => {
      const result = sanitizeModelMessageForProvider(message)
      if (result.changed) {
        changedMessages += 1
      }
      sanitized.push(result.message)
    }

    for (let index = 0; index < history.length; index += 1) {
      const message = history[index]
      if (message.role === 'user') {
        pushSanitized(message)
        stableLength = sanitized.length
        continue
      }

      if (message.role === 'tool') {
        removedMessages += 1
        continue
      }

      if (message.role === 'assistant' && isReplayUnsafeAssistantMessage(message)) {
        removedMessages += 1
        stableLength = sanitized.length
        continue
      }

      const toolCallIds = this.extractAssistantToolCallIds(message)
      if (!toolCallIds.length) {
        pushSanitized(message)
        stableLength = sanitized.length
        continue
      }

      const collectedMessages: ModelMessage[] = [message]
      const resultIds = new Set<string>()
      let nextIndex = index + 1

      while (nextIndex < history.length) {
        const nextMessage = history[nextIndex]
        if (nextMessage.role !== 'tool') {
          break
        }

        collectedMessages.push(nextMessage)
        for (const resultId of this.extractToolResultIds(nextMessage)) {
          resultIds.add(resultId)
        }
        nextIndex += 1
      }

      const hasAllResults = toolCallIds.every((toolCallId) => resultIds.has(toolCallId))
      if (!hasAllResults) {
        removedMessages += (sanitized.length - stableLength) + collectedMessages.length
        sanitized.length = stableLength
        index = nextIndex - 1
        continue
      }

      collectedMessages.forEach((collectedMessage) => pushSanitized(collectedMessage))
      stableLength = sanitized.length
      index = nextIndex - 1
    }

    const budgeted = sanitizeModelHistoryForProvider(sanitized)

    return {
      history: budgeted.changedMessages > 0 ? budgeted.history : sanitized,
      removedMessages,
      changedMessages: changedMessages + budgeted.changedMessages,
    }
  }

  compactHistory(
    model: string,
    systemPrompt: string,
    history: ModelMessage[],
    options: EstimateContextUsageOptions = {},
  ): HistoryCompactionResult {
    const estimatedBefore = this.estimateContextUsage(model, systemPrompt, history, options)
    const targetPercent = this.getCompactionTargetPercent()
    if (estimatedBefore.percent < this.compactionPercent) {
      return {
        compacted: false,
        history,
        estimatedBefore,
        estimatedAfter: estimatedBefore,
        removedMessages: 0,
        passes: 0,
        keptRecentTurns: 0,
        targetPercent,
      }
    }

    let currentHistory = history
    let currentEstimate = estimatedBefore
    let passes = 0
    let keptRecentTurns = 0

    while (
      passes < this.maxCompactionPasses
      && currentEstimate.percent > targetPercent
    ) {
      const candidate = this.buildCompactionCandidate(
        model,
        systemPrompt,
        currentHistory,
        currentEstimate,
        targetPercent,
        options,
      )
      if (!candidate) {
        break
      }

      const madeProgress =
        candidate.estimatedAfter.estimatedTokens < currentEstimate.estimatedTokens
        || candidate.history.length < currentHistory.length
      if (!madeProgress) {
        break
      }

      currentHistory = candidate.history
      currentEstimate = candidate.estimatedAfter
      keptRecentTurns = candidate.keptRecentTurns
      passes += 1
    }

    if (!passes) {
      return {
        compacted: false,
        history,
        estimatedBefore,
        estimatedAfter: estimatedBefore,
        removedMessages: 0,
        passes: 0,
        keptRecentTurns: 0,
        targetPercent,
      }
    }

    return {
      compacted: true,
      history: currentHistory,
      estimatedBefore,
      estimatedAfter: currentEstimate,
      removedMessages: Math.max(history.length - currentHistory.length, 0),
      passes,
      keptRecentTurns,
      targetPercent,
    }
  }

  buildFallbackHistory(history: ModelMessage[]): ModelMessage[] {
    const lastUserMessage = [...history].reverse().find((message) => message.role === 'user')
    if (lastUserMessage) {
      return [lastUserMessage]
    }

    const lastAssistantPreview = [...history]
      .reverse()
      .find((message) => message.role === 'assistant')
    const preview = lastAssistantPreview ? this.previewText(this.extractTextContent(lastAssistantPreview)) : null
    if (preview) {
      return [
        {
          role: 'user',
          content: `继续处理刚才的任务。最近上下文摘要：${preview}`,
        },
      ]
    }

    return [
      {
        role: 'user',
        content: '继续处理当前任务。',
      },
    ]
  }

  private extractAssistantToolCallIds(message: ModelMessage): string[] {
    if (message.role !== 'assistant' || !Array.isArray(message.content)) {
      return []
    }

    return message.content
      .filter((part): part is ToolCallPart => this.isToolCallPart(part))
      .map((part) => part.toolCallId)
  }

  private extractToolResultIds(message: ModelMessage): string[] {
    if (message.role !== 'tool' || !Array.isArray(message.content)) {
      return []
    }

    return message.content
      .filter((part): part is ToolResultPart => this.isToolResultPart(part))
      .map((part) => part.toolCallId)
  }

  private extractTextContent(message: ModelMessage): string {
    if (typeof message.content === 'string') {
      return message.content
    }

    if (!Array.isArray(message.content)) {
      return ''
    }

    return message.content
      .filter((part): part is { type: 'text'; text: string } =>
        typeof part === 'object'
        && part !== null
        && 'type' in part
        && (part as { type?: string }).type === 'text'
        && 'text' in part,
      )
      .map((part) => part.text)
      .join(' ')
  }

  private isToolCallPart(part: unknown): part is ToolCallPart {
    return typeof part === 'object'
      && part !== null
      && 'type' in part
      && (part as { type?: string }).type === 'tool-call'
      && 'toolCallId' in part
      && 'toolName' in part
      && 'input' in part
  }

  private isToolResultPart(part: unknown): part is ToolResultPart {
    return typeof part === 'object'
      && part !== null
      && 'type' in part
      && (part as { type?: string }).type === 'tool-result'
      && 'toolCallId' in part
      && 'toolName' in part
      && 'output' in part
  }

  private splitHistoryIntoTurns(history: ModelMessage[]): HistoryTurn[] {
    const turns: HistoryTurn[] = []
    let currentMessages: ModelMessage[] = []

    history.forEach((message) => {
      if (message.role === 'user' && currentMessages.length) {
        turns.push({ messages: currentMessages })
        currentMessages = []
      }

      currentMessages.push(message)
    })

    if (currentMessages.length) {
      turns.push({ messages: currentMessages })
    }

    return turns
  }

  private buildCompactionCandidate(
    model: string,
    systemPrompt: string,
    history: ModelMessage[],
    estimatedBefore: ContextUsageEstimate,
    targetPercent: number,
    options: EstimateContextUsageOptions,
  ): HistoryCompactionCandidate | null {
    const existingSummarySections = this.extractExistingCompactionSummarySections(history)
    const turns = this.splitHistoryIntoTurns(
      history.filter((message) => !this.isCompactionSummaryMessage(message))
    )
    if (!turns.length) {
      return null
    }

    const maxKeepRecentTurns = this.hasSummarySections(existingSummarySections)
      ? turns.length
      : turns.length - 1
    if (maxKeepRecentTurns < this.minRecentTurnsToKeep) {
      return null
    }

    let strongestReduction: HistoryCompactionCandidate | null = null

    for (
      let keepRecentTurns = maxKeepRecentTurns;
      keepRecentTurns >= this.minRecentTurnsToKeep;
      keepRecentTurns -= 1
    ) {
      const olderTurns = turns.slice(0, Math.max(turns.length - keepRecentTurns, 0))
      if (!olderTurns.length && !this.hasSummarySections(existingSummarySections)) {
        continue
      }

      const recentTurns = turns.slice(-keepRecentTurns)
      const summary = this.buildCompactionSummary(existingSummarySections, olderTurns)
      if (!summary) {
        continue
      }

      const compactedHistory: ModelMessage[] = [
        {
          role: 'assistant',
          content: summary,
        },
        ...recentTurns.flatMap((turn) => turn.messages),
      ]
      const estimatedAfter = this.estimateContextUsage(
        model,
        systemPrompt,
        compactedHistory,
        options,
      )
      const candidate = {
        history: compactedHistory,
        estimatedAfter,
        keptRecentTurns: keepRecentTurns,
      }

      if (estimatedAfter.percent <= targetPercent) {
        return candidate
      }

      if (!strongestReduction || this.isStrongerReductionCandidate(candidate, strongestReduction)) {
        strongestReduction = candidate
      }
    }

    if (!strongestReduction) {
      return null
    }

    const madeProgress =
      strongestReduction.estimatedAfter.estimatedTokens < estimatedBefore.estimatedTokens
      || strongestReduction.history.length < history.length
    return madeProgress ? strongestReduction : null
  }

  private buildCompactionSummary(
    existingSummarySections: SummarySections,
    olderTurns: HistoryTurn[],
  ): string | null {
    const sections = this.cloneSummarySections(existingSummarySections)
    let shouldCaptureGoal = sections.goal.length === 0
    olderTurns.forEach((turn) => {
      const turnSections = this.summarizeTurnSections(turn, shouldCaptureGoal)
      this.mergeSummarySections(sections, turnSections)
      if (turnSections.goal.length) {
        shouldCaptureGoal = false
      }
    })

    const lines = this.renderSummarySections(sections)
    if (!lines.length) {
      return null
    }

    return [COMPACTION_PREFIX, COMPACTION_INSTRUCTION, ...lines].join('\n')
  }

  private summarizeTurnSections(turn: HistoryTurn, includeGoal: boolean): SummarySections {
    const sections = this.createEmptySummarySections()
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
        this.addSummaryItem(sections, 'goal', goalPreview)
      }
    }

    this.extractDecisionHighlights(assistantPreviews).forEach((item) => {
      this.addSummaryItem(sections, 'decisions', item)
    })
    this.extractFileHighlights(allTextSources).forEach((item) => {
      this.addSummaryItem(sections, 'files', item)
    })
    this.extractOpenIssueHighlights(allTextSources).forEach((item) => {
      this.addSummaryItem(sections, 'openIssues', item)
    })
    this.extractVerificationHighlights([...assistantPreviews, ...toolResultPreviews]).forEach((item) => {
      this.addSummaryItem(sections, 'verification', item)
    })

    const progress = this.buildTurnProgressHighlight(
      userPreview,
      assistantPreview,
      toolResultPreview,
      toolNames,
    )
    if (progress) {
      this.addSummaryItem(sections, 'progress', progress)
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
      segments.push(`请求：${userPreview}`)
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
    turn: HistoryTurn,
    role: Extract<ModelMessage['role'], 'assistant' | 'user'>,
  ): string[] {
    return turn.messages
      .filter((message) =>
        message.role === role && (role !== 'assistant' || !this.isCompactionSummaryMessage(message))
      )
      .map((message) => this.previewText(this.extractTextContent(message), this.maxSummaryLength + 120))
      .filter((preview): preview is string => !!preview)
  }

  private getTurnToolNames(turn: HistoryTurn): string[] {
    const toolNames: string[] = []
    const seen = new Set<string>()

    turn.messages.forEach((message) => {
      if (message.role === 'assistant' && Array.isArray(message.content)) {
        message.content
          .filter((part): part is ToolCallPart => this.isToolCallPart(part))
          .forEach((part) => {
            if (!seen.has(part.toolName)) {
              seen.add(part.toolName)
              toolNames.push(part.toolName)
            }
          })
      }

      if (message.role === 'tool' && Array.isArray(message.content)) {
        message.content
          .filter((part): part is ToolResultPart => this.isToolResultPart(part))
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

  private collectTurnToolResultPreviews(turn: HistoryTurn): string[] {
    const previews: string[] = []

    for (let messageIndex = turn.messages.length - 1; messageIndex >= 0; messageIndex -= 1) {
      const message = turn.messages[messageIndex]
      if (message.role !== 'tool' || !Array.isArray(message.content)) {
        continue
      }

      for (let partIndex = message.content.length - 1; partIndex >= 0; partIndex -= 1) {
        const part = message.content[partIndex]
        if (!this.isToolResultPart(part)) {
          continue
        }

        const outputPreview = this.previewUnknown(part.output, this.maxToolPreviewLength)
        if (outputPreview) {
          previews.push(`${part.toolName}: ${outputPreview}`)
        }
      }
    }

    return previews
  }

  private extractExistingCompactionSummarySections(history: ModelMessage[]): SummarySections {
    const sections = this.createEmptySummarySections()

    history.forEach((message) => {
      const summary = this.extractCompactionSummaryText(message)
      if (!summary) {
        return
      }

      this.mergeSummarySections(sections, this.parseCompactionSummary(summary))
    })

    return sections
  }

  private isStrongerReductionCandidate(
    candidate: HistoryCompactionCandidate,
    currentBest: HistoryCompactionCandidate,
  ): boolean {
    if (candidate.estimatedAfter.estimatedTokens !== currentBest.estimatedAfter.estimatedTokens) {
      return candidate.estimatedAfter.estimatedTokens < currentBest.estimatedAfter.estimatedTokens
    }

    if (candidate.history.length !== currentBest.history.length) {
      return candidate.history.length < currentBest.history.length
    }

    return candidate.keptRecentTurns < currentBest.keptRecentTurns
  }

  private createEmptySummarySections(): SummarySections {
    return {
      goal: [],
      decisions: [],
      files: [],
      openIssues: [],
      verification: [],
      progress: [],
    }
  }

  private cloneSummarySections(sections: SummarySections): SummarySections {
    return {
      goal: [...sections.goal],
      decisions: [...sections.decisions],
      files: [...sections.files],
      openIssues: [...sections.openIssues],
      verification: [...sections.verification],
      progress: [...sections.progress],
    }
  }

  private hasSummarySections(sections: SummarySections): boolean {
    return SummarySectionOrder.some((key) => sections[key].length > 0)
  }

  private mergeSummarySections(target: SummarySections, incoming: SummarySections): void {
    SummarySectionOrder.forEach((key) => {
      incoming[key].forEach((item) => {
        this.addSummaryItem(target, key, item)
      })
    })
  }

  private addSummaryItem(
    sections: SummarySections,
    key: SummarySectionKey,
    item: string,
  ): void {
    const sanitized = this.sanitizeSummaryItem(item, key)
    if (!sanitized || sections[key].includes(sanitized)) {
      return
    }

    sections[key].push(sanitized)
  }

  private sanitizeSummaryItem(item: string, key: SummarySectionKey): string | null {
    const normalized = item
      .trim()
      .replace(/\s+\|\s+/g, ' / ')
      .replace(/\s+/g, ' ')
    if (!normalized) {
      return null
    }

    return this.previewText(normalized, SummarySectionItemLengths[key])
  }

  private renderSummarySections(sections: SummarySections): string[] {
    const lines: string[] = []

    SummarySectionOrder.forEach((key) => {
      const selectedItems = this.selectSummarySectionItems(key, sections[key])
      if (!selectedItems.length) {
        return
      }

      const value = this.buildSummarySectionValue(key, selectedItems)
      if (!value) {
        return
      }

      this.appendSummaryLine(lines, `- ${SummarySectionLabels[key]}：${value}`)
    })

    return lines
  }

  private buildSummarySectionValue(
    key: SummarySectionKey,
    items: string[],
  ): string | null {
    let currentItems = [...items]

    while (currentItems.length) {
      const joined = currentItems.join(' | ')
      if (joined.length <= SummarySectionLineLengths[key]) {
        return joined
      }

      if (currentItems.length === 1) {
        return this.previewText(currentItems[0], SummarySectionLineLengths[key])
      }

      currentItems = this.dropLessImportantSummaryItems(key, currentItems)
    }

    return null
  }

  private dropLessImportantSummaryItems(
    key: SummarySectionKey,
    items: string[],
  ): string[] {
    switch (key) {
      case 'goal':
        return [items[0]]
      case 'decisions':
        return items.length > 2
          ? [items[0], ...items.slice(2)]
          : [items[0]]
      case 'progress':
        return [items[items.length - 1]]
      default:
        return items.slice(1)
    }
  }

  private selectSummarySectionItems(
    key: SummarySectionKey,
    items: string[],
  ): string[] {
    if (items.length <= SummarySectionMaxItems[key]) {
      return items
    }

    switch (key) {
      case 'goal': {
        const first = items[0]
        const last = items[items.length - 1]
        return first === last ? [first] : [first, last]
      }
      case 'decisions': {
        return [items[0], ...items.slice(-(SummarySectionMaxItems[key] - 1))]
      }
      case 'progress': {
        const first = items[0]
        const last = items[items.length - 1]
        return first === last ? [first] : [first, last]
      }
      case 'files':
        return this.selectFileSummaryItems(items, SummarySectionMaxItems[key])
      default:
        return items.slice(-SummarySectionMaxItems[key])
    }
  }

  private selectFileSummaryItems(items: string[], maxItems: number): string[] {
    const looksLikeExplicitFile = (item: string): boolean =>
      item.includes('/') || /\.[A-Za-z0-9]{1,10}$/.test(item)
    const explicitFiles = items.filter(looksLikeExplicitFile)
    const moduleNames = items.filter((item) => !looksLikeExplicitFile(item))
    const selected = explicitFiles.length
      ? explicitFiles.slice(0, maxItems)
      : []

    if (selected.length < maxItems) {
      selected.push(...moduleNames.slice(0, maxItems - selected.length))
    }

    return selected
  }

  private parseCompactionSummary(summary: string): SummarySections {
    const sections = this.createEmptySummarySections()

    summary
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => !!line && line !== COMPACTION_INSTRUCTION && line !== LEGACY_COMPACTION_INSTRUCTION)
      .forEach((line) => {
        this.consumeCompactionSummaryLine(sections, line)
      })

    return sections
  }

  private consumeCompactionSummaryLine(sections: SummarySections, line: string): void {
    const normalized = line.replace(/^-+\s*/, '').trim()
    if (!normalized) {
      return
    }

    if (normalized.startsWith('承接信息：')) {
      this.consumeCompactionSummaryLine(sections, normalized.slice('承接信息：'.length).trim())
      return
    }

    if (normalized.startsWith('Carryover:')) {
      this.consumeCompactionSummaryLine(sections, normalized.slice('Carryover:'.length).trim())
      return
    }

    const structuredMatch = this.matchStructuredSummaryLine(normalized)
    if (structuredMatch) {
      structuredMatch.items.forEach((item) => {
        this.addSummaryItem(sections, structuredMatch.key, item)
      })
      return
    }

    if (normalized.startsWith('初始目标：')) {
      this.addSummaryItem(sections, 'goal', normalized.slice('初始目标：'.length).trim())
      return
    }

    if (normalized.startsWith('Initial goal:')) {
      this.addSummaryItem(sections, 'goal', normalized.slice('Initial goal:'.length).trim())
      return
    }

    if (normalized.startsWith('最近历史进展：')) {
      const value = normalized.slice('最近历史进展：'.length).trim()
      this.addSummaryItem(sections, 'progress', value)
      this.enrichSummarySectionsFromLegacyLine(sections, value)
      return
    }

    if (normalized.startsWith('Latest prior progress:')) {
      const value = normalized.slice('Latest prior progress:'.length).trim()
      this.addSummaryItem(sections, 'progress', value)
      this.enrichSummarySectionsFromLegacyLine(sections, value)
      return
    }

    if (normalized.startsWith('进展：')) {
      const value = normalized.slice('进展：'.length).trim()
      this.addSummaryItem(sections, 'progress', value)
      this.enrichSummarySectionsFromLegacyLine(sections, value)
      return
    }

    if (normalized.startsWith('Progress:')) {
      const value = normalized.slice('Progress:'.length).trim()
      this.addSummaryItem(sections, 'progress', value)
      this.enrichSummarySectionsFromLegacyLine(sections, value)
      return
    }

    this.addSummaryItem(sections, 'progress', normalized)
    this.enrichSummarySectionsFromLegacyLine(sections, normalized)
  }

  private matchStructuredSummaryLine(
    line: string,
  ): { key: SummarySectionKey; items: string[] } | null {
    for (const key of SummarySectionOrder) {
      const labels = [`${SummarySectionLabels[key]}：`, `${SummarySectionLabels[key]}:`, `${LegacySummarySectionLabels[key]}:`]
      const matchedLabel = labels.find((label) => line.startsWith(label))
      if (matchedLabel) {
        return {
          key,
          items: this.splitSummaryItems(line.slice(matchedLabel.length).trim()),
        }
      }
    }

    return null
  }

  private splitSummaryItems(value: string): string[] {
    return value
      .split(/\s+\|\s+/)
      .map((item) => item.trim())
      .filter(Boolean)
  }

  private enrichSummarySectionsFromLegacyLine(
    sections: SummarySections,
    line: string,
  ): void {
    this.extractDecisionHighlights([line]).forEach((item) => {
      this.addSummaryItem(sections, 'decisions', item)
    })
    this.extractFileHighlights([line]).forEach((item) => {
      this.addSummaryItem(sections, 'files', item)
    })
    this.extractOpenIssueHighlights([line]).forEach((item) => {
      this.addSummaryItem(sections, 'openIssues', item)
    })
    this.extractVerificationHighlights([line]).forEach((item) => {
      this.addSummaryItem(sections, 'verification', item)
    })
  }

  private extractDecisionHighlights(texts: string[]): string[] {
    return this.extractSentenceHighlights(texts, (sentence) => this.isDecisionSentence(sentence))
  }

  private extractOpenIssueHighlights(texts: string[]): string[] {
    return this.extractSentenceHighlights(texts, (sentence) => this.isOpenIssueSentence(sentence))
  }

  private extractVerificationHighlights(texts: string[]): string[] {
    return this.extractSentenceHighlights(texts, (sentence) => this.isVerificationSentence(sentence))
  }

  private extractSentenceHighlights(
    texts: string[],
    predicate: (sentence: string) => boolean,
  ): string[] {
    const highlights: string[] = []
    const seen = new Set<string>()

    texts.forEach((text) => {
      this.extractSentences(text).forEach((sentence) => {
        if (!predicate(sentence)) {
          return
        }

        const preview = this.previewText(sentence, this.maxSummaryLength)
        if (!preview || seen.has(preview)) {
          return
        }

        seen.add(preview)
        highlights.push(preview)
      })
    })

    return highlights
  }

  private extractSentences(text: string): string[] {
    return text
      .split(/\n+|\s+\|\s+|(?<=[。！？!?;；])\s+|(?<=\.)\s+(?=[A-Z0-9`'"\u4e00-\u9fff])/u)
      .map((sentence) => sentence.trim())
      .filter(Boolean)
  }

  private isDecisionSentence(sentence: string): boolean {
    const normalized = sentence.toLowerCase()
    return [
      'decision',
      'decided',
      'choose',
      'chosen',
      'switch',
      'migrate',
      'move',
      'store',
      'persist',
      'serialize',
      'rename',
      'require',
      'default',
      'fallback',
      'treat',
      'route',
      'compact',
      'compress',
      'only accept',
      '统一',
      '改成',
      '改为',
      '只认',
      '挪到',
      '移动到',
      '落到',
      '存到',
      '要求',
      '必须',
      '不再',
      '默认',
      '收口',
      '压成',
      '迁移',
      '必传',
    ].some((keyword) => normalized.includes(keyword))
  }

  private extractFileHighlights(texts: string[]): string[] {
    const files: string[] = []
    const seen = new Set<string>()

    texts.forEach((text) => {
      const matches = [
        ...text.matchAll(FilePathPattern),
        ...text.matchAll(ModuleNamePattern),
      ]
      matches.forEach((match) => {
        const value = this.previewText(match[0], SummarySectionItemLengths.files)
        if (!value || seen.has(value)) {
          return
        }

        seen.add(value)
        files.push(value)
      })
    })

    return files
  }

  private isOpenIssueSentence(sentence: string): boolean {
    const normalized = sentence.toLowerCase()
    return [
      'open issue',
      'remaining issue',
      'remaining risk',
      'still ',
      'still`',
      'pending',
      'todo',
      'follow up',
      'blocked',
      'blocker',
      'problem',
      'limitation',
      'risk',
      'not yet',
      'need to',
      'needs ',
      'unable',
      'cannot',
      'failed because',
      '待处理',
      '未解决',
      '还有',
      '仍然',
      '问题',
      '阻塞',
      '限制',
      '后续',
      '还没',
      '待办',
    ].some((keyword) => normalized.includes(keyword))
  }

  private isVerificationSentence(sentence: string): boolean {
    const normalized = sentence.toLowerCase()
    const hasVerificationSubject = [
      'test',
      'typecheck',
      'lint',
      'build',
      'verify',
      'verification',
      'pytest',
      'jest',
      'vitest',
      'tsc',
      'bun run',
      'npm run',
      'pnpm',
      'yarn',
      'cargo test',
      'go test',
    ].some((keyword) => normalized.includes(keyword))

    const hasVerificationOutcome = [
      'ran ',
      ' run ',
      'passed',
      'failed',
      'timed out',
      'success',
      '通过',
      '失败',
      '报错',
      '超时',
      '跑过了',
      '验证',
    ].some((keyword) => normalized.includes(keyword))

    return hasVerificationSubject && hasVerificationOutcome
  }

  private appendSummaryLine(lines: string[], line: string): void {
    const normalizedLine = line.trim()
    if (!normalizedLine || lines.length >= this.maxSummaryLines) {
      return
    }

    const nextLines = [...lines, normalizedLine]
    const nextLength = [COMPACTION_PREFIX, COMPACTION_INSTRUCTION, ...nextLines].join('\n').length
    if (nextLength > this.maxSummaryCharacters) {
      return
    }

    lines.push(normalizedLine)
  }

  private extractCompactionSummaryText(message: ModelMessage): string | null {
    if (message.role !== 'assistant' || typeof message.content !== 'string') {
      return null
    }

    if (message.content.startsWith(COMPACTION_PREFIX)) {
      return message.content.slice(COMPACTION_PREFIX.length).trim()
    }

    if (message.content.startsWith(LEGACY_COMPACTION_PREFIX)) {
      return message.content.slice(LEGACY_COMPACTION_PREFIX.length).trim()
    }

    return null
  }

  private isCompactionSummaryMessage(message: ModelMessage): boolean {
    return !!this.extractCompactionSummaryText(message)
  }

  private previewUnknown(value: unknown, maxLength = this.maxSummaryLength): string | null {
    if (typeof value === 'string') {
      return this.previewText(value, maxLength)
    }

    if (typeof value === 'number' || typeof value === 'boolean') {
      return this.previewText(String(value), maxLength)
    }

    if (value == null) {
      return null
    }

    try {
      const serialized = JSON.stringify(value)
      if (!serialized || serialized === '{}' || serialized === '[]' || serialized === 'null') {
        return null
      }

      return this.previewText(serialized, maxLength)
    } catch {
      return null
    }
  }

  private previewText(text: string, maxLength = this.maxSummaryLength): string | null {
    const normalized = text.trim().replace(/\s+/g, ' ')
    if (!normalized) {
      return null
    }

    return normalized.length > maxLength
      ? `${normalized.slice(0, maxLength)}…`
      : normalized
  }
}

export type {
  ContextUsageEstimate,
  HistoryCompactionResult,
  HistorySanitizationResult,
}
export { AgentHistoryHelper }
