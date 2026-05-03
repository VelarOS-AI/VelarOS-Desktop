import { createHash } from 'crypto'
import { basename } from 'path'
import type { ModelMessage } from 'ai'
import { MemoryKinds } from '@shared/constants/storage'
import { platformCompatibility } from '@shared/utils/PlatformCompatibilityHelper'
import type {
  MemoryRecord,
  MemoryUpsertInput,
  WorkspaceVerificationPlan,
} from '@shared/types'
import type { CodingSessionMemoryCandidate } from '../CodingSessionTracker'

interface BuildCodingMemoryBundleOptions {
  initialMessages: ModelMessage[]
  history: ModelMessage[]
  candidate: CodingSessionMemoryCandidate
  workspaceRoot: string
  taskPathHints?: string[]
  structuralPaths?: string[]
  symbolHints?: string[]
  verificationPlan?: WorkspaceVerificationPlan | null
  existingProjectMemory?: MemoryRecord | null
  existingTaskMemory?: MemoryRecord | null
}

interface CodingMemoryBundle {
  sessionMemory: MemoryUpsertInput
  projectMemory: MemoryUpsertInput
  taskMemory: MemoryUpsertInput | null
}

interface CodingContextOptions {
  initialMessages: ModelMessage[]
  workspaceRoot: string
  projectMemory?: MemoryRecord | null
  taskMemory?: MemoryRecord | null
  recentSessions?: MemoryRecord[]
  currentPaths?: string[]
  taskPathHints?: string[]
  structuralPaths?: string[]
  symbolHints?: string[]
  verificationPlan?: WorkspaceVerificationPlan | null
}

type BuildCodingRecallContextOptions = CodingContextOptions
type BuildCodingStrategyContextOptions = CodingContextOptions

interface BuildFailedVerificationRecoveryOptions extends CodingContextOptions {
  failedCommand: string
  failureStatus: 'failed' | 'timed-out'
  failureIssues?: string[]
}

interface CodingRecallProfile {
  focusPaths: string[]
  verificationCommands: string[]
  preferredToolFlow: string[]
  symbolHints: string[]
  recentEntries: string[]
  outcomeHighlights: string[]
}

interface CodingStrategySnapshot {
  focusPaths: string[]
  hintedSymbols: string[]
  structuralPaths: string[]
  validationCommands: string[]
  suggestedToolFlow: string[]
  verificationNote: string | null
}

class AgentMemoryHelper {
  private readonly maxTitleLength = 96
  private readonly maxSummaryLength = 220
  private readonly maxOutcomeLength = 400
  private readonly maxRecentEntries = 8

  buildCodingMemoryBundle(options: BuildCodingMemoryBundleOptions): CodingMemoryBundle | null {
    if (!this.shouldPersistCandidate(options.candidate)) {
      return null
    }

    const detectedUserTask = this.extractLatestUserText(options.initialMessages)
    const userTask = detectedUserTask ?? '已验证的编码会话'
    const assistantOutcome = this.extractLatestAssistantText(options.history)
    const changedPaths = options.candidate.changedPaths.slice(0, 12)
    const verificationNotes = options.candidate.verificationNotes.slice(-6)
    const symbolHints = (options.symbolHints ?? []).slice(0, 8)
    const structuralPaths = (options.structuralPaths ?? []).slice(0, 8)
    const suggestedToolFlow = this.buildSuggestedToolFlow(
      this.mergeStringValues(changedPaths, options.taskPathHints ?? [], 8),
      symbolHints,
      structuralPaths,
      options.verificationPlan?.suggestions.map((suggestion) => suggestion.command) ?? [],
    )
    const latestEntry = this.buildRecentEntry(userTask, changedPaths, verificationNotes)

    return {
      sessionMemory: this.buildSessionMemory(
        userTask,
        assistantOutcome,
        changedPaths,
        verificationNotes,
        structuralPaths,
        symbolHints,
        suggestedToolFlow,
        options.workspaceRoot,
        options.candidate,
      ),
      projectMemory: this.buildProjectMemory(
        userTask,
        assistantOutcome,
        latestEntry,
        changedPaths,
        verificationNotes,
        structuralPaths,
        symbolHints,
        suggestedToolFlow,
        options.workspaceRoot,
        options.existingProjectMemory ?? null,
      ),
      taskMemory: detectedUserTask
        ? this.buildTaskMemory(
            userTask,
            assistantOutcome,
            latestEntry,
            changedPaths,
            verificationNotes,
            structuralPaths,
            symbolHints,
            suggestedToolFlow,
            options.workspaceRoot,
            options.existingTaskMemory ?? null,
          )
        : null,
    }
  }

  buildCodingRecallContext(options: BuildCodingRecallContextOptions): string | null {
    const sections: string[] = []
    const userTask = this.extractLatestUserText(options.initialMessages)
    const projectMemory = options.projectMemory ?? null
    const taskMemory = options.taskMemory ?? null
    const recentSessions = (options.recentSessions ?? []).slice(0, 3)
    const currentPaths = (options.currentPaths ?? []).slice(0, 6)
    const taskPathHints = (options.taskPathHints ?? []).slice(0, 6)
    const structuralPaths = (options.structuralPaths ?? []).slice(0, 6)
    const symbolHints = (options.symbolHints ?? []).slice(0, 6)
    const projectProfile = this.buildRecallProfile(projectMemory, recentSessions)
    const taskProfile = this.buildRecallProfile(taskMemory, recentSessions)

    if (currentPaths.length || taskPathHints.length) {
      sections.push([
        '当前信号',
        taskPathHints.length ? `- 任务路径提示：${taskPathHints.join(', ')}` : null,
        currentPaths.length ? `- 当前变更路径：${currentPaths.join(', ')}` : null,
      ].filter((line): line is string => !!line).join('\n'))
    }

    if (structuralPaths.length || symbolHints.length) {
      sections.push([
        '结构信号',
        symbolHints.length ? `- 符号提示：${symbolHints.join(', ')}` : null,
        structuralPaths.length ? `- 相关结构路径：${structuralPaths.join(', ')}` : null,
      ].filter((line): line is string => !!line).join('\n'))
    }

    if (projectMemory) {
      sections.push([
        '项目记忆',
        `- ${projectMemory.title}: ${projectMemory.summary}`,
        ...this.buildProfileLines(projectProfile),
      ].join('\n'))
    }

    if (taskMemory) {
      sections.push([
        '任务记忆',
        `- ${taskMemory.title}: ${taskMemory.summary}`,
        ...this.buildProfileLines(taskProfile),
      ].join('\n'))
    }

    if (recentSessions.length) {
      sections.push([
        '相关已验证会话',
        ...recentSessions.map((memory) => `- ${memory.title}: ${memory.summary}`),
      ].join('\n'))
    }

    if (!sections.length) {
      return null
    }

    const header = userTask
      ? `为当前任务召回的编码上下文：${this.truncate(userTask, this.maxSummaryLength)}`
      : `为当前工作区召回的编码上下文：${options.workspaceRoot}`

    return [
      header,
      '把召回记忆视作有帮助的先验上下文，在依赖它之前先与当前工作区重新确认。',
      ...sections,
    ].join('\n\n')
  }

  buildCodingStrategyContext(options: BuildCodingStrategyContextOptions): string | null {
    const snapshot = this.createCodingStrategySnapshot(options)
    if (!snapshot) {
      return null
    }
    const concreteMoves = this.buildConcreteToolMoves(snapshot)

    const lines = [
      snapshot.focusPaths.length
        ? `- 优先检查：${snapshot.focusPaths.join(', ')}`
        : null,
      snapshot.hintedSymbols.length
        ? `- 尽早检查相关符号：${snapshot.hintedSymbols.join(', ')}`
        : null,
      snapshot.structuralPaths.length
        ? `- 审查相关结构与导入影响：${snapshot.structuralPaths.join(', ')}`
        : null,
      snapshot.suggestedToolFlow.length
        ? `- 建议的首轮工具流：${snapshot.suggestedToolFlow.join(' -> ')}`
        : null,
      snapshot.validationCommands.length
        ? `- 可能的验证顺序：${snapshot.validationCommands.join(' -> ')}`
        : null,
      snapshot.verificationNote
        ? `- 验证说明：${snapshot.verificationNote}`
        : null,
      ...concreteMoves.map((move) => `- 具体起手动作：${move}`),
    ].filter((line): line is string => !!line)

    if (!lines.length) {
      return null
    }

    return [
      '建议的初始编码策略',
      ...lines,
    ].join('\n')
  }

  buildCodingPreflightReminder(options: BuildCodingStrategyContextOptions): string | null {
    const strategy = this.buildCodingStrategyContext(options)
    if (!strategy) {
      return null
    }

    return [
      '在下结论之前，先检查当前工作区上下文。',
      strategy,
      '在判断无需继续工作之前，先使用相关的读取、搜索、符号或 Git 工具。',
    ].join('\n\n')
  }

  buildInitialCodingStrategyReminder(options: BuildCodingStrategyContextOptions): string | null {
    const strategy = this.buildCodingStrategyContext(options)
    if (!strategy) {
      return null
    }

    return [
      '对于这次编码任务，请先检查工作区，再下结论或开始修改。',
      strategy,
      '除非当前工作区立刻证明没有必要，否则请把建议的工具流作为默认起手动作。',
    ].join('\n\n')
  }

  buildCodingExecutionGuardrail(options: BuildCodingStrategyContextOptions): string | null {
    const snapshot = this.createCodingStrategySnapshot(options)
    if (!snapshot) {
      return null
    }

    const concreteMoves = this.buildConcreteToolMoves(snapshot)
    return [
      '编码执行护栏',
      '- 只要这些信号仍然相关，就不要在至少进行一次真实工作区检查之前结束这次编码任务。',
      snapshot.suggestedToolFlow.length
        ? `- 默认起手顺序：${snapshot.suggestedToolFlow.join(' -> ')}`
        : null,
      ...concreteMoves.slice(0, 3).map((move) => `- 起手动作：${move}`),
      '- 每轮尽量批量推进：并行只读工具、read_files 批量读取、edit_file 批量修改同一文件。',
      '- 如果你修改了文件，先完成剩余实现并检查 diff；聚焦验证只在准备收尾时集中执行，再宣称成功。',
    ].filter((line): line is string => !!line).join('\n')
  }

  buildStalledCodingRecoveryReminder(options: BuildCodingStrategyContextOptions): string | null {
    const snapshot = this.createCodingStrategySnapshot(options)
    if (!snapshot) {
      return null
    }

    const concreteMoves = this.buildConcreteToolMoves(snapshot)
    if (!concreteMoves.length) {
      return null
    }

    return [
      '你仍然没有检查工作区。现在请执行以下任一具体下一步来恢复流程：',
      ...concreteMoves.map((move) => `- ${move}`),
      '完成后继续执行剩余的建议工具流，不要过早结束。',
    ].join('\n')
  }

  buildFailedVerificationRecoveryReminder(
    options: BuildFailedVerificationRecoveryOptions,
  ): string | null {
    const snapshot = this.createCodingStrategySnapshot(options)
    const concreteMoves = snapshot
      ? this.buildConcreteToolMoves(snapshot)
      : ['使用 git_diff 或 read_changed_files 先检查已改动的代码，再决定是否结束']
    const issuePreview = (options.failureIssues ?? []).slice(0, 3)

    return [
      '你最近一次验证仍然存在未解决的失败。',
      `- 失败命令：\`${options.failedCommand}\``,
      `- 状态：${options.failureStatus}`,
      ...issuePreview.map((issue) => `- 问题：${issue}`),
      ...concreteMoves.slice(0, 3).map((move) => `- 恢复动作：${move}`),
      `- 在结束任务之前，请在检查或修复后重新运行 \`${options.failedCommand}\`，或明确说明当前阻塞点。`,
    ].join('\n')
  }

  getProjectMemoryId(workspaceRoot: string): string {
    return `project:${this.hashKey(workspaceRoot)}`
  }

  getTaskMemoryId(initialMessages: ModelMessage[], workspaceRoot: string): string | null {
    const userTask = this.extractLatestUserText(initialMessages)
    if (!userTask) {
      return null
    }

    return `task:${this.hashKey(`${workspaceRoot}\n${this.normalizeTaskKey(userTask)}`)}`
  }

  getTaskKey(task: string): string {
    return this.normalizeTaskKey(task)
  }

  getTaskPathHints(messages: ModelMessage[]): string[] {
    const task = this.extractLatestUserText(messages)
    if (!task) {
      return []
    }

    const rawMatches = task.match(/[`'"]?([A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)+|[A-Za-z0-9_.-]+\.[A-Za-z0-9]+)[`'"]?/g) ?? []
    const hints = rawMatches
      .map((value) => this.normalizePathHint(value))
      .filter((value): value is string => !!value)

    return hints
      .filter((value, index, values) => values.indexOf(value) === index)
      .slice(0, 8)
  }

  getTaskSymbolHints(messages: ModelMessage[]): string[] {
    const task = this.extractLatestUserText(messages)
    if (!task) {
      return []
    }

    const rawMatches = task.match(/[`'"]?([A-Za-z_$][\w$]{2,})[`'"]?/g) ?? []
    return rawMatches
      .map((value) => value.replace(/^[`'"]+|[`'"]+$/g, ''))
      .filter((value) => this.isLikelySymbolHint(value))
      .filter((value, index, values) => values.indexOf(value) === index)
      .slice(0, 8)
  }

  rankSessionMemories(
    memories: MemoryRecord[],
    taskPathHints: string[],
    currentPaths: string[],
    structuralPaths: string[] = [],
    symbolHints: string[] = [],
  ): MemoryRecord[] {
    const normalizedTaskHints = taskPathHints.map((path) => this.normalizeComparablePath(path))
    const normalizedCurrentPaths = currentPaths.map((path) => this.normalizeComparablePath(path))
    const normalizedStructuralPaths = structuralPaths.map((path) => this.normalizeComparablePath(path))

    return [...memories].sort((left, right) => {
      const rightScore = this.scoreSessionMemory(
        right,
        normalizedTaskHints,
        normalizedCurrentPaths,
        normalizedStructuralPaths,
        symbolHints,
      )
      const leftScore = this.scoreSessionMemory(
        left,
        normalizedTaskHints,
        normalizedCurrentPaths,
        normalizedStructuralPaths,
        symbolHints,
      )
      if (rightScore !== leftScore) {
        return rightScore - leftScore
      }

      return right.updatedAt - left.updatedAt
    })
  }

  private shouldPersistCandidate(candidate: CodingSessionMemoryCandidate): boolean {
    return (
      !!candidate.changedPaths.length
      && candidate.inspectedAfterLatestEdit
      && candidate.verifiedAfterLatestEdit
      && candidate.verificationStatus === 'passed'
    )
  }

  private buildSessionMemory(
    userTask: string,
    assistantOutcome: string | null,
    changedPaths: string[],
    verificationNotes: string[],
    structuralPaths: string[],
    symbolHints: string[],
    suggestedToolFlow: string[],
    workspaceRoot: string,
    candidate: CodingSessionMemoryCandidate,
  ): MemoryUpsertInput {
    const taskKey = this.getTaskKey(userTask)
    const title = this.truncate(`编码：${userTask}`, this.maxTitleLength)
    const summary = this.truncate(
      `已验证的编码改动涉及 ${changedPaths.length} 个文件：${changedPaths.slice(0, 4).join(', ')}`,
      this.maxSummaryLength,
    )
    const contentParts = [
      `任务\n${userTask}`,
      `变更路径\n${changedPaths.join('\n')}`,
      structuralPaths.length ? `结构路径\n${structuralPaths.join('\n')}` : null,
      symbolHints.length ? `相关符号\n${symbolHints.join('\n')}` : null,
      suggestedToolFlow.length ? `建议工具流\n${suggestedToolFlow.join('\n')}` : null,
      verificationNotes.length ? `验证记录\n${verificationNotes.join('\n')}` : null,
      assistantOutcome ? `结果\n${this.truncate(assistantOutcome, this.maxOutcomeLength)}` : null,
    ].filter((part): part is string => !!part)

    return {
      kind: MemoryKinds.SESSION,
      title,
      summary,
      content: contentParts.join('\n\n'),
      source: 'agent:coding-session',
      tags: ['coding', 'verified-session'],
      metadata: {
        workspaceRoot,
        taskKey,
        changedPaths,
        structuralPaths,
        verificationStatus: candidate.verificationStatus,
        verificationNotes,
        symbolHints,
        suggestedToolFlow,
      },
    }
  }

  private buildProjectMemory(
    userTask: string,
    assistantOutcome: string | null,
    latestEntry: string,
    changedPaths: string[],
    verificationNotes: string[],
    structuralPaths: string[],
    symbolHints: string[],
    suggestedToolFlow: string[],
    workspaceRoot: string,
    existingProjectMemory: MemoryRecord | null,
  ): MemoryUpsertInput {
    const projectName = basename(workspaceRoot) || workspaceRoot
    const recentEntries = this.mergeRecentEntries(existingProjectMemory, latestEntry)
    const focusPaths = this.mergeStringValues(
      this.readStringArrayMetadata(existingProjectMemory, 'focusPaths'),
      [...changedPaths, ...structuralPaths],
      12,
    )
    const verificationCommands = this.mergeStringValues(
      this.readStringArrayMetadata(existingProjectMemory, 'verificationCommands'),
      this.extractVerificationCommands(verificationNotes),
      8,
    )
    const outcomeHighlights = this.mergeStringValues(
      this.readStringArrayMetadata(existingProjectMemory, 'outcomeHighlights'),
      assistantOutcome ? [this.truncate(assistantOutcome, this.maxOutcomeLength)] : [],
      6,
    )
    const preferredToolFlow = this.mergeStringValues(
      this.readStringArrayMetadata(existingProjectMemory, 'preferredToolFlow'),
      suggestedToolFlow,
      6,
    )
    const rememberedSymbols = this.mergeStringValues(
      this.readStringArrayMetadata(existingProjectMemory, 'symbolHints'),
      symbolHints,
      8,
    )

    return {
      id: this.getProjectMemoryId(workspaceRoot),
      kind: MemoryKinds.PROJECT,
      title: this.truncate(`项目：${projectName}`, this.maxTitleLength),
      summary: this.truncate(
        `最近已验证的编码工作：${userTask}`,
        this.maxSummaryLength,
      ),
      content: [
        `工作区\n${workspaceRoot}`,
        `最近已验证的编码会话\n${recentEntries.map((entry) => `- ${entry}`).join('\n')}`,
        focusPaths.length ? `高频关注路径\n${focusPaths.map((path) => `- ${path}`).join('\n')}` : null,
        verificationCommands.length
          ? `偏好的验证命令\n${verificationCommands.map((command) => `- ${command}`).join('\n')}`
          : null,
        preferredToolFlow.length
          ? `偏好的工具流\n${preferredToolFlow.map((tool) => `- ${tool}`).join('\n')}`
          : null,
        rememberedSymbols.length
          ? `记住的符号\n${rememberedSymbols.map((symbol) => `- ${symbol}`).join('\n')}`
          : null,
        assistantOutcome ? `最新结果\n${this.truncate(assistantOutcome, this.maxOutcomeLength)}` : null,
      ].filter((part): part is string => !!part).join('\n\n'),
      source: 'agent:project-memory',
      tags: ['coding', 'project-memory', projectName],
      metadata: {
        workspaceRoot,
        projectName,
        lastTask: userTask,
        lastChangedPaths: changedPaths,
        verificationNotes,
        recentSessions: recentEntries,
        focusPaths,
        structuralPaths: this.mergeStringValues(
          this.readStringArrayMetadata(existingProjectMemory, 'structuralPaths'),
          structuralPaths,
          12,
        ),
        verificationCommands,
        preferredToolFlow,
        symbolHints: rememberedSymbols,
        outcomeHighlights,
      },
    }
  }

  private buildTaskMemory(
    userTask: string,
    assistantOutcome: string | null,
    latestEntry: string,
    changedPaths: string[],
    verificationNotes: string[],
    structuralPaths: string[],
    symbolHints: string[],
    suggestedToolFlow: string[],
    workspaceRoot: string,
    existingTaskMemory: MemoryRecord | null,
  ): MemoryUpsertInput {
    const taskKey = this.getTaskKey(userTask)
    const recentEntries = this.mergeRecentEntries(existingTaskMemory, latestEntry)
    const focusPaths = this.mergeStringValues(
      this.readStringArrayMetadata(existingTaskMemory, 'focusPaths'),
      [...changedPaths, ...structuralPaths],
      12,
    )
    const verificationCommands = this.mergeStringValues(
      this.readStringArrayMetadata(existingTaskMemory, 'verificationCommands'),
      this.extractVerificationCommands(verificationNotes),
      8,
    )
    const outcomeHighlights = this.mergeStringValues(
      this.readStringArrayMetadata(existingTaskMemory, 'outcomeHighlights'),
      assistantOutcome ? [this.truncate(assistantOutcome, this.maxOutcomeLength)] : [],
      6,
    )
    const preferredToolFlow = this.mergeStringValues(
      this.readStringArrayMetadata(existingTaskMemory, 'preferredToolFlow'),
      suggestedToolFlow,
      6,
    )
    const rememberedSymbols = this.mergeStringValues(
      this.readStringArrayMetadata(existingTaskMemory, 'symbolHints'),
      symbolHints,
      8,
    )

    return {
      id: `task:${this.hashKey(`${workspaceRoot}\n${this.normalizeTaskKey(userTask)}`)}`,
      kind: MemoryKinds.TASK,
      title: this.truncate(`任务：${userTask}`, this.maxTitleLength),
      summary: this.truncate(
        `已验证的实现路径：${userTask}`,
        this.maxSummaryLength,
      ),
      content: [
        `任务\n${userTask}`,
        `最近已验证的实现路径\n${recentEntries.map((entry) => `- ${entry}`).join('\n')}`,
        `最新变更路径\n${changedPaths.join('\n')}`,
        focusPaths.length ? `任务关注路径\n${focusPaths.map((path) => `- ${path}`).join('\n')}` : null,
        verificationCommands.length
          ? `任务验证命令\n${verificationCommands.map((command) => `- ${command}`).join('\n')}`
          : null,
        preferredToolFlow.length
          ? `任务偏好工具流\n${preferredToolFlow.map((tool) => `- ${tool}`).join('\n')}`
          : null,
        rememberedSymbols.length
          ? `任务符号\n${rememberedSymbols.map((symbol) => `- ${symbol}`).join('\n')}`
          : null,
        verificationNotes.length ? `验证记录\n${verificationNotes.join('\n')}` : null,
        assistantOutcome ? `最新结果\n${this.truncate(assistantOutcome, this.maxOutcomeLength)}` : null,
      ].filter((part): part is string => !!part).join('\n\n'),
      source: 'agent:task-memory',
      tags: ['coding', 'task-memory'],
      metadata: {
        workspaceRoot,
        taskKey,
        task: userTask,
        lastChangedPaths: changedPaths,
        verificationNotes,
        recentSessions: recentEntries,
        focusPaths,
        structuralPaths: this.mergeStringValues(
          this.readStringArrayMetadata(existingTaskMemory, 'structuralPaths'),
          structuralPaths,
          12,
        ),
        verificationCommands,
        preferredToolFlow,
        symbolHints: rememberedSymbols,
        outcomeHighlights,
      },
    }
  }

  private buildRecentEntry(
    userTask: string,
    changedPaths: string[],
    verificationNotes: string[],
  ): string {
    const pathPreview = changedPaths.slice(0, 3).join(', ')
    const verificationPreview = verificationNotes[0] ?? '已验证'
    return this.truncate(
      `${userTask} | 文件：${pathPreview} | ${verificationPreview}`,
      this.maxSummaryLength,
    )
  }

  private mergeRecentEntries(existingMemory: MemoryRecord | null, latestEntry: string): string[] {
    const previous = this.readRecentEntries(existingMemory)
    return [latestEntry, ...previous.filter((entry) => entry !== latestEntry)]
      .slice(0, this.maxRecentEntries)
  }

  private mergeStringValues(existing: string[], next: string[], limit: number): string[] {
    return [...next, ...existing.filter((value) => !next.includes(value))]
      .filter((value, index, values) => value && values.indexOf(value) === index)
      .slice(0, limit)
  }

  private scoreSessionMemory(
    memory: MemoryRecord,
    taskPathHints: string[],
    currentPaths: string[],
    structuralPaths: string[],
    symbolHints: string[],
  ): number {
    const memoryPaths = this.readMemoryPaths(memory)
    const taskOverlap = this.countPathOverlap(memoryPaths, taskPathHints)
    const currentOverlap = this.countPathOverlap(memoryPaths, currentPaths)
    const structuralOverlap = this.countPathOverlap(memoryPaths, structuralPaths)
    const symbolMentions = this.countSymbolMentions(memory, symbolHints)
    return (currentOverlap * 4) + (structuralOverlap * 3.5) + (taskOverlap * 3) + (symbolMentions * 2)
  }

  private countPathOverlap(memoryPaths: string[], targetPaths: string[]): number {
    if (!memoryPaths.length || !targetPaths.length) {
      return 0
    }

    let score = 0
    for (const memoryPath of memoryPaths) {
      for (const targetPath of targetPaths) {
        if (memoryPath === targetPath) {
          score += 2
          continue
        }

        if (memoryPath.endsWith(`/${targetPath}`) || targetPath.endsWith(`/${memoryPath}`)) {
          score += 1.5
          continue
        }

        if (basename(memoryPath) === basename(targetPath)) {
          score += 1
        }
      }
    }

    return score
  }

  private readMemoryPaths(memory: MemoryRecord): string[] {
    return this.mergeStringValues(
      this.readStringArrayMetadata(memory, 'focusPaths'),
      this.readStringArrayMetadata(memory, 'changedPaths')
        .concat(this.readStringArrayMetadata(memory, 'structuralPaths'))
        .concat(this.readStringArrayMetadata(memory, 'lastChangedPaths')),
      16,
    ).map((path) => this.normalizeComparablePath(path))
  }

  private countSymbolMentions(memory: MemoryRecord, symbolHints: string[]): number {
    if (!symbolHints.length) {
      return 0
    }

    const haystack = `${memory.title}\n${memory.summary}\n${memory.content}`.toLowerCase()
    let score = 0

    for (const symbol of symbolHints) {
      const normalized = symbol.toLowerCase()
      if (haystack.includes(normalized)) {
        score += 1
      }
    }

    return score
  }

  private readRecentEntries(memory: MemoryRecord | null): string[] {
    return this.readStringArrayMetadata(memory, 'recentSessions')
  }

  private readStringArrayMetadata(memory: MemoryRecord | null, key: string): string[] {
    if (!memory?.metadata || typeof memory.metadata !== 'object') {
      return []
    }

    const value = (memory.metadata as Record<string, unknown>)[key]
    if (!Array.isArray(value)) {
      return []
    }

    return value.filter((entry): entry is string => typeof entry === 'string')
  }

  private extractVerificationCommands(verificationNotes: string[]): string[] {
    return verificationNotes
      .map((note) => {
        const separatorIndex = note.indexOf(' ')
        return separatorIndex >= 0 ? note.slice(separatorIndex + 1).trim() : ''
      })
      .filter((command, index, commands) =>
        command && commands.indexOf(command) === index,
      )
  }

  private buildRecallProfile(
    memory: MemoryRecord | null,
    recentSessions: MemoryRecord[],
  ): CodingRecallProfile {
    const sessionFocusPaths = recentSessions.flatMap((session) =>
      this.readStringArrayMetadata(session, 'changedPaths').slice(0, 3),
    )
    const sessionVerificationCommands = recentSessions.flatMap((session) =>
      this.extractVerificationCommands(this.readStringArrayMetadata(session, 'verificationNotes')),
    )
    const sessionOutcomeHighlights = recentSessions
      .map((session) => session.summary)
      .filter((summary, index, summaries) =>
        summary && summaries.indexOf(summary) === index,
      )

    return {
      focusPaths: this.mergeStringValues(
        this.readStringArrayMetadata(memory, 'focusPaths'),
        sessionFocusPaths,
        6,
      ),
      verificationCommands: this.mergeStringValues(
        this.readStringArrayMetadata(memory, 'verificationCommands'),
        sessionVerificationCommands,
        5,
      ),
      preferredToolFlow: this.mergeStringValues(
        this.readStringArrayMetadata(memory, 'preferredToolFlow'),
        recentSessions.flatMap((session) => this.readStringArrayMetadata(session, 'suggestedToolFlow')),
        6,
      ),
      symbolHints: this.mergeStringValues(
        this.readStringArrayMetadata(memory, 'symbolHints'),
        recentSessions.flatMap((session) => this.readStringArrayMetadata(session, 'symbolHints')),
        6,
      ),
      recentEntries: this.readRecentEntries(memory).slice(0, 3),
      outcomeHighlights: this.mergeStringValues(
        this.readStringArrayMetadata(memory, 'outcomeHighlights'),
        sessionOutcomeHighlights,
        3,
      ),
    }
  }

  private buildProfileLines(profile: CodingRecallProfile): string[] {
    const lines: string[] = []

    if (profile.focusPaths.length) {
      lines.push(`- 关注路径：${profile.focusPaths.join(', ')}`)
    }

    if (profile.verificationCommands.length) {
      lines.push(`- 验证偏好：${profile.verificationCommands.join(' | ')}`)
    }

    if (profile.preferredToolFlow.length) {
      lines.push(`- 偏好工具流：${profile.preferredToolFlow.join(' -> ')}`)
    }

    if (profile.symbolHints.length) {
      lines.push(`- 记住的符号：${profile.symbolHints.join(', ')}`)
    }

    lines.push(...profile.recentEntries.map((entry) => `- 已验证路径：${entry}`))
    lines.push(...profile.outcomeHighlights.map((entry) => `- 结果提示：${entry}`))
    return lines
  }

  private createCodingStrategySnapshot(
    options: BuildCodingStrategyContextOptions,
  ): CodingStrategySnapshot | null {
    const recentSessions = options.recentSessions ?? []
    const projectProfile = this.buildRecallProfile(options.projectMemory ?? null, recentSessions)
    const taskProfile = this.buildRecallProfile(options.taskMemory ?? null, recentSessions)
    const pathSignals: string[] = [
      ...(options.currentPaths ?? []),
      ...(options.taskPathHints ?? []),
      ...(options.structuralPaths ?? []),
    ]
    const focusPaths = this.mergeStringValues(
      pathSignals,
      this.mergeStringValues(taskProfile.focusPaths, projectProfile.focusPaths, 8),
      8,
    ).slice(0, 6)
    const incomingSymbols = (options.symbolHints ?? []).slice(0, 5)
    const hintedSymbols = this.mergeStringValues(
      incomingSymbols,
      this.mergeStringValues(taskProfile.symbolHints, projectProfile.symbolHints, 6),
      6,
    ).slice(0, 5)
    const validationCommands = this.mergeStringValues(
      options.verificationPlan?.suggestions.map((suggestion) => suggestion.command) ?? [],
      this.mergeStringValues(taskProfile.verificationCommands, projectProfile.verificationCommands, 6),
      6,
    ).slice(0, 4)
    const structuralPaths = (options.structuralPaths ?? []).slice(0, 5)
    const suggestedToolFlow = this.mergeStringValues(
      this.buildSuggestedToolFlow(
        focusPaths,
        hintedSymbols,
        structuralPaths,
        validationCommands,
      ),
      this.mergeStringValues(taskProfile.preferredToolFlow, projectProfile.preferredToolFlow, 6),
      6,
    )
    const verificationNote = options.verificationPlan?.notes[0] ?? null

    if (
      !focusPaths.length
      && !hintedSymbols.length
      && !structuralPaths.length
      && !suggestedToolFlow.length
      && !validationCommands.length
      && !verificationNote
    ) {
      return null
    }

    return {
      focusPaths,
      hintedSymbols,
      structuralPaths,
      validationCommands,
      suggestedToolFlow,
      verificationNote,
    }
  }

  private buildConcreteToolMoves(snapshot: CodingStrategySnapshot): string[] {
    const moves: string[] = []

    if (snapshot.focusPaths.length) {
      moves.push(`先对这些路径使用 read_files：${snapshot.focusPaths.slice(0, 3).join(', ')}`)
    } else {
      moves.push('先使用 find_files 确认可能的目标文件')
    }

    if (snapshot.hintedSymbols.length) {
      moves.push(`对这些符号使用 find_symbols：${snapshot.hintedSymbols.slice(0, 3).join(', ')}`)
    }

    if (snapshot.structuralPaths.length) {
      moves.push(`围绕这些路径使用 analyze_change_impact：${snapshot.structuralPaths.slice(0, 3).join(', ')}`)
    }

    if (snapshot.validationCommands.length) {
      moves.push('编辑前先使用 suggest_verification，把验证方案提前考虑进去')
    }

    return moves.slice(0, 4)
  }

  private hashKey(value: string): string {
    return createHash('sha1')
      .update(value)
      .digest('hex')
  }

  private normalizeTaskKey(task: string): string {
    return task.trim().replace(/\s+/g, ' ').toLowerCase()
  }

  buildRecallQuery(messages: ModelMessage[], workspaceRoot: string): string {
    const task = this.extractLatestUserText(messages)
    if (task) {
      return task
    }

    const pathHints = this.getTaskPathHints(messages)
    if (pathHints.length) {
      return pathHints.join(' ')
    }

    return basename(workspaceRoot) || 'coding'
  }

  private extractLatestUserText(messages: ModelMessage[]): string | null {
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const message = messages[index]
      if (message.role !== 'user') continue
      const text = this.extractTextContent(message)
      if (text) return text
    }

    return null
  }

  private extractLatestAssistantText(messages: ModelMessage[]): string | null {
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const message = messages[index]
      if (message.role !== 'assistant') continue
      const text = this.extractTextContent(message)
      if (text) return text
    }

    return null
  }

  private extractTextContent(message: ModelMessage): string | null {
    if (typeof message.content === 'string') {
      return this.normalizeText(message.content)
    }

    if (!Array.isArray(message.content)) {
      return null
    }

    const text = message.content
      .filter((part): part is { type: 'text'; text: string } =>
        typeof part === 'object'
        && part !== null
        && 'type' in part
        && (part as { type?: string }).type === 'text'
        && 'text' in part,
      )
      .map((part) => part.text)
      .join(' ')

    return this.normalizeText(text)
  }

  private normalizeText(value: string): string | null {
    const normalized = value.trim().replace(/\s+/g, ' ')
    return normalized || null
  }

  private normalizePathHint(value: string): string | null {
    const normalized = platformCompatibility.toPortablePathText(value.trim())
      .replace(/^[`'"]+|[`'"],.:;!?]+$/g, '')
      .replace(/^\.?\//, '')
    return normalized || null
  }

  private normalizeComparablePath(value: string): string {
    return platformCompatibility.toPortablePathText(value.trim()).replace(/^\.?\//, '')
  }

  private isLikelySymbolHint(value: string): boolean {
    const normalized = value.trim()
    if (normalized.length < 3) {
      return false
    }

    const commonWords = new Set([
      'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'file', 'files',
      'path', 'paths', 'need', 'make', 'move', 'read', 'write', 'update', 'change',
      'build', 'test', 'lint', 'code', 'task', 'project',
    ])

    if (commonWords.has(normalized.toLowerCase())) {
      return false
    }

    return /[A-Z_$]/.test(normalized) || normalized.includes('_') || normalized.includes('$')
  }

  private buildSuggestedToolFlow(
    focusPaths: string[],
    symbolHints: string[],
    structuralPaths: string[],
    validationCommands: string[],
  ): string[] {
    const flow: string[] = []

    if (focusPaths.length) {
      flow.push('read_files')
    } else {
      flow.push('find_files')
    }

    if (symbolHints.length) {
      flow.push('find_symbols')
    }

    if (structuralPaths.length) {
      flow.push('analyze_change_impact')
    }

    if (validationCommands.length) {
      flow.push('suggest_verification')
    } else {
      flow.push('get_project_info')
    }

    return flow.filter((tool, index, tools) => tools.indexOf(tool) === index)
  }

  private truncate(value: string, maxLength: number): string {
    return value.length > maxLength ? `${value.slice(0, maxLength - 1)}…` : value
  }
}

export type {
  BuildCodingMemoryBundleOptions,
  BuildCodingRecallContextOptions,
  BuildCodingStrategyContextOptions,
  CodingContextOptions,
  CodingMemoryBundle,
}
export { AgentMemoryHelper }
