import { basename } from 'node:path'

import { MemoryKinds } from '@velaros/core/constants/storage'
import type { MemoryRecord, MemoryUpsertInput } from '@velaros/core/types'

import { MemoryMetadata } from './metadata'
import { MemoryText } from './text'
import { CodingMemoryToolFlow } from './tool-flow'
import type {
  BuildCodingMemoryBundleOptions,
  CodingMemoryBundle,
  CodingMemoryCandidateReviewReason,
  CodingSessionMemoryCandidate,
} from './types'

class CodingMemoryPersistence {
  constructor(
    private readonly textHelper = new MemoryText(),
    private readonly metadataHelper = new MemoryMetadata(textHelper),
    private readonly toolFlowHelper = new CodingMemoryToolFlow(),
  ) {}

  private readonly maxTitleLength = 96
  private readonly maxSummaryLength = 220
  private readonly maxOutcomeLength = 400

  public buildCodingMemoryBundle(options: BuildCodingMemoryBundleOptions): Nullable<CodingMemoryBundle> {
    if (!this.shouldPersistCandidate(options.candidate)) {
      return null
    }

    const detectedUserTask = this.textHelper.extractLatestUserText(options.initialMessages)
    const userTask = detectedUserTask ?? '已验证的编码会话'
    const assistantOutcome = this.textHelper.extractLatestAssistantText(options.history)
    const changedPaths = options.candidate.changedPaths.slice(0, 12)
    const verificationNotes = options.candidate.verificationNotes.slice(-6)
    const symbolHints = (options.symbolHints ?? []).slice(0, 8)
    const structuralPaths = (options.structuralPaths ?? []).slice(0, 8)
    const suggestedToolFlow = this.toolFlowHelper.buildSuggestedToolFlow(
      this.metadataHelper.mergeStringValues(changedPaths, options.taskPathHints ?? [], 8),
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
        (isPresent(options.existingProjectMemory) ? options.existingProjectMemory : null),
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
            (isPresent(options.existingTaskMemory) ? options.existingTaskMemory : null),
          )
        : null,
    }
  }

  public buildCodingReviewCandidate(options: BuildCodingMemoryBundleOptions): Nullable<MemoryUpsertInput> {
    if (this.shouldPersistCandidate(options.candidate) || options.candidate.changedPaths.isEmpty) {
      return null
    }

    const detectedUserTask = this.textHelper.extractLatestUserText(options.initialMessages)
    const userTask = detectedUserTask ?? '待确认的编码会话'
    const assistantOutcome = this.textHelper.extractLatestAssistantText(options.history)
    const changedPaths = options.candidate.changedPaths.slice(0, 12)
    const verificationNotes = options.candidate.verificationNotes.slice(-6)
    const hasReviewableSignal = (
      !!assistantOutcome
      || !verificationNotes.isEmpty
      || options.candidate.inspectedAfterLatestEdit
    )
    if (!hasReviewableSignal) {
      return null
    }

    const symbolHints = (options.symbolHints ?? []).slice(0, 8)
    const structuralPaths = (options.structuralPaths ?? []).slice(0, 8)
    const suggestedToolFlow = this.toolFlowHelper.buildSuggestedToolFlow(
      this.metadataHelper.mergeStringValues(changedPaths, options.taskPathHints ?? [], 8),
      symbolHints,
      structuralPaths,
      options.verificationPlan?.suggestions.map((suggestion) => suggestion.command) ?? [],
    )
    const reviewReasons = this.buildReviewReasons(options.candidate)
    const taskKey = this.textHelper.getTaskKey(userTask)
    const candidateId = this.buildReviewCandidateId(
      options.workspaceRoot,
      taskKey,
      changedPaths,
      reviewReasons,
      verificationNotes,
    )
    const reviewReasonText = reviewReasons.map((reason) => this.formatReviewReason(reason))
    const title = this.textHelper.truncate(`待确认：${userTask}`, this.maxTitleLength)
    const summary = this.textHelper.truncate(
      `待确认的编码沉淀涉及 ${changedPaths.length} 个文件：${reviewReasonText[0] ?? '需要人工确认'}`,
      this.maxSummaryLength,
    )
    const contentParts = [
      '候选状态\nneeds_review',
      `任务\n${userTask}`,
      `需要确认的原因\n${reviewReasonText.join('\n')}`,
      `变更路径\n${changedPaths.join('\n')}`,
      !structuralPaths.isEmpty ? `结构路径\n${structuralPaths.join('\n')}` : null,
      !symbolHints.isEmpty ? `相关符号\n${symbolHints.join('\n')}` : null,
      !suggestedToolFlow.isEmpty ? `建议工具流\n${suggestedToolFlow.join('\n')}` : null,
      !verificationNotes.isEmpty ? `验证记录\n${verificationNotes.join('\n')}` : null,
      assistantOutcome ? `结果\n${this.textHelper.truncate(assistantOutcome, this.maxOutcomeLength)}` : null,
      '处理建议\n确认准确后再提升为正式项目/任务/会话记忆；如果不准确，可以删除该候选。',
    ].filter((part): part is string => !!part)

    return {
      id: candidateId,
      kind: MemoryKinds.SESSION,
      title,
      summary,
      content: contentParts.join('\n\n'),
      source: 'agent:coding-memory-candidate',
      tags: ['coding', 'memory-candidate', 'needs-review'],
      metadata: {
        workspaceRoot: options.workspaceRoot,
        taskKey,
        task: userTask,
        changedPaths,
        structuralPaths,
        verificationStatus: options.candidate.verificationStatus,
        verificationNotes,
        symbolHints,
        suggestedToolFlow,
        reviewState: 'needs_review',
        reviewKind: 'coding-session',
        reviewReasons,
        promoteTargets: detectedUserTask ? ['session', 'project', 'task'] : ['session', 'project'],
        candidateGeneratedAt: Date.now(),
      },
    }
  }

  private shouldPersistCandidate(candidate: CodingSessionMemoryCandidate): boolean {
    return (
      !candidate.changedPaths.isEmpty
      && candidate.inspectedAfterLatestEdit
      && candidate.verifiedAfterLatestEdit
      && candidate.verificationStatus === 'passed'
    )
  }

  private buildReviewReasons(
    candidate: CodingSessionMemoryCandidate,
  ): CodingMemoryCandidateReviewReason[] {
    const reasons: CodingMemoryCandidateReviewReason[] = []

    if (!candidate.inspectedAfterLatestEdit) {
      reasons.push('latest_edit_not_inspected')
    }

    if (!candidate.verifiedAfterLatestEdit) {
      reasons.push('latest_edit_not_verified')
    }

    if (candidate.verificationStatus !== 'passed') {
      reasons.push('verification_not_passed')
    }

    return !reasons.isEmpty ? reasons : ['low_confidence']
  }

  private formatReviewReason(reason: CodingMemoryCandidateReviewReason): string {
    switch (reason) {
      case 'latest_edit_not_inspected':
        return '最新改动后还没有重新检查相关文件'
      case 'latest_edit_not_verified':
        return '最新改动后还没有运行验证命令'
      case 'verification_not_passed':
        return '验证状态尚未通过'
      case 'low_confidence':
        return '信息不足，需要人工确认'
    }
  }

  private buildReviewCandidateId(
    workspaceRoot: string,
    taskKey: string,
    changedPaths: string[],
    reviewReasons: CodingMemoryCandidateReviewReason[],
    verificationNotes: string[],
  ): string {
    return `candidate:${this.textHelper.hashKey([
      workspaceRoot,
      taskKey,
      changedPaths.join('\n'),
      reviewReasons.join(','),
      verificationNotes.join('\n'),
    ].join('\n\n'))}`
  }

  private buildSessionMemory(
    userTask: string,
    assistantOutcome: Nullable<string>,
    changedPaths: string[],
    verificationNotes: string[],
    structuralPaths: string[],
    symbolHints: string[],
    suggestedToolFlow: string[],
    workspaceRoot: string,
    candidate: CodingSessionMemoryCandidate,
  ): MemoryUpsertInput {
    const taskKey = this.textHelper.getTaskKey(userTask)
    const title = this.textHelper.truncate(`编码：${userTask}`, this.maxTitleLength)
    const summary = this.textHelper.truncate(
      `已验证的编码改动涉及 ${changedPaths.length} 个文件：${changedPaths.slice(0, 4).join(', ')}`,
      this.maxSummaryLength,
    )
    const contentParts = [
      `任务\n${userTask}`,
      `变更路径\n${changedPaths.join('\n')}`,
      !structuralPaths.isEmpty ? `结构路径\n${structuralPaths.join('\n')}` : null,
      !symbolHints.isEmpty ? `相关符号\n${symbolHints.join('\n')}` : null,
      !suggestedToolFlow.isEmpty ? `建议工具流\n${suggestedToolFlow.join('\n')}` : null,
      !verificationNotes.isEmpty ? `验证记录\n${verificationNotes.join('\n')}` : null,
      assistantOutcome ? `结果\n${this.textHelper.truncate(assistantOutcome, this.maxOutcomeLength)}` : null,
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
    assistantOutcome: Nullable<string>,
    latestEntry: string,
    changedPaths: string[],
    verificationNotes: string[],
    structuralPaths: string[],
    symbolHints: string[],
    suggestedToolFlow: string[],
    workspaceRoot: string,
    existingProjectMemory: Nullable<MemoryRecord>,
  ): MemoryUpsertInput {
    const projectName = basename(workspaceRoot) || workspaceRoot
    const recentEntries = this.metadataHelper.mergeRecentEntries(existingProjectMemory, latestEntry)
    const focusPaths = this.metadataHelper.mergeStringValues(
      this.metadataHelper.readStringArrayMetadata(existingProjectMemory, 'focusPaths'),
      [...changedPaths, ...structuralPaths],
      12,
    )
    const verificationCommands = this.metadataHelper.mergeStringValues(
      this.metadataHelper.readStringArrayMetadata(existingProjectMemory, 'verificationCommands'),
      this.metadataHelper.extractVerificationCommands(verificationNotes),
      8,
    )
    const outcomeHighlights = this.metadataHelper.mergeStringValues(
      this.metadataHelper.readStringArrayMetadata(existingProjectMemory, 'outcomeHighlights'),
      assistantOutcome ? [this.textHelper.truncate(assistantOutcome, this.maxOutcomeLength)] : [],
      6,
    )
    const preferredToolFlow = this.metadataHelper.mergeStringValues(
      this.metadataHelper.readStringArrayMetadata(existingProjectMemory, 'preferredToolFlow'),
      suggestedToolFlow,
      6,
    )
    const rememberedSymbols = this.metadataHelper.mergeStringValues(
      this.metadataHelper.readStringArrayMetadata(existingProjectMemory, 'symbolHints'),
      symbolHints,
      8,
    )

    return {
      id: this.getProjectMemoryId(workspaceRoot),
      kind: MemoryKinds.PROJECT,
      title: this.textHelper.truncate(`项目：${projectName}`, this.maxTitleLength),
      summary: this.textHelper.truncate(
        `最近已验证的编码工作：${userTask}`,
        this.maxSummaryLength,
      ),
      content: [
        `工作区\n${workspaceRoot}`,
        `最近已验证的编码会话\n${recentEntries.map((entry) => `- ${entry}`).join('\n')}`,
        !focusPaths.isEmpty ? `高频关注路径\n${focusPaths.map((path) => `- ${path}`).join('\n')}` : null,
        !verificationCommands.isEmpty
          ? `偏好的验证命令\n${verificationCommands.map((command) => `- ${command}`).join('\n')}`
          : null,
        !preferredToolFlow.isEmpty
          ? `偏好的工具流\n${preferredToolFlow.map((tool) => `- ${tool}`).join('\n')}`
          : null,
        !rememberedSymbols.isEmpty
          ? `记住的符号\n${rememberedSymbols.map((symbol) => `- ${symbol}`).join('\n')}`
          : null,
        assistantOutcome ? `最新结果\n${this.textHelper.truncate(assistantOutcome, this.maxOutcomeLength)}` : null,
      ].filter((part): part is string => !!part).join('\n\n'),
      source: 'agent:project-memory',
      tags: ['coding', 'project-memory', projectName],
      metadata: {
        ...(existingProjectMemory?.metadata ?? {}),
        workspaceRoot,
        projectName,
        lastTask: userTask,
        lastChangedPaths: changedPaths,
        verificationNotes,
        recentSessions: recentEntries,
        focusPaths,
        structuralPaths: this.metadataHelper.mergeStringValues(
          this.metadataHelper.readStringArrayMetadata(existingProjectMemory, 'structuralPaths'),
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
    assistantOutcome: Nullable<string>,
    latestEntry: string,
    changedPaths: string[],
    verificationNotes: string[],
    structuralPaths: string[],
    symbolHints: string[],
    suggestedToolFlow: string[],
    workspaceRoot: string,
    existingTaskMemory: Nullable<MemoryRecord>,
  ): MemoryUpsertInput {
    const taskKey = this.textHelper.getTaskKey(userTask)
    const recentEntries = this.metadataHelper.mergeRecentEntries(existingTaskMemory, latestEntry)
    const focusPaths = this.metadataHelper.mergeStringValues(
      this.metadataHelper.readStringArrayMetadata(existingTaskMemory, 'focusPaths'),
      [...changedPaths, ...structuralPaths],
      12,
    )
    const verificationCommands = this.metadataHelper.mergeStringValues(
      this.metadataHelper.readStringArrayMetadata(existingTaskMemory, 'verificationCommands'),
      this.metadataHelper.extractVerificationCommands(verificationNotes),
      8,
    )
    const outcomeHighlights = this.metadataHelper.mergeStringValues(
      this.metadataHelper.readStringArrayMetadata(existingTaskMemory, 'outcomeHighlights'),
      assistantOutcome ? [this.textHelper.truncate(assistantOutcome, this.maxOutcomeLength)] : [],
      6,
    )
    const preferredToolFlow = this.metadataHelper.mergeStringValues(
      this.metadataHelper.readStringArrayMetadata(existingTaskMemory, 'preferredToolFlow'),
      suggestedToolFlow,
      6,
    )
    const rememberedSymbols = this.metadataHelper.mergeStringValues(
      this.metadataHelper.readStringArrayMetadata(existingTaskMemory, 'symbolHints'),
      symbolHints,
      8,
    )

    return {
      id: this.getTaskMemoryId(userTask, workspaceRoot),
      kind: MemoryKinds.TASK,
      title: this.textHelper.truncate(`任务：${userTask}`, this.maxTitleLength),
      summary: this.textHelper.truncate(
        `已验证的实现路径：${userTask}`,
        this.maxSummaryLength,
      ),
      content: [
        `任务\n${userTask}`,
        `最近已验证的实现路径\n${recentEntries.map((entry) => `- ${entry}`).join('\n')}`,
        `最新变更路径\n${changedPaths.join('\n')}`,
        !focusPaths.isEmpty ? `任务关注路径\n${focusPaths.map((path) => `- ${path}`).join('\n')}` : null,
        !verificationCommands.isEmpty
          ? `任务验证命令\n${verificationCommands.map((command) => `- ${command}`).join('\n')}`
          : null,
        !preferredToolFlow.isEmpty
          ? `任务偏好工具流\n${preferredToolFlow.map((tool) => `- ${tool}`).join('\n')}`
          : null,
        !rememberedSymbols.isEmpty
          ? `任务符号\n${rememberedSymbols.map((symbol) => `- ${symbol}`).join('\n')}`
          : null,
        !verificationNotes.isEmpty ? `验证记录\n${verificationNotes.join('\n')}` : null,
        assistantOutcome ? `最新结果\n${this.textHelper.truncate(assistantOutcome, this.maxOutcomeLength)}` : null,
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
        structuralPaths: this.metadataHelper.mergeStringValues(
          this.metadataHelper.readStringArrayMetadata(existingTaskMemory, 'structuralPaths'),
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
    return this.textHelper.truncate(
      `${userTask} | 文件：${pathPreview} | ${verificationPreview}`,
      this.maxSummaryLength,
    )
  }

  private getProjectMemoryId(workspaceRoot: string): string {
    return `project:${this.textHelper.hashKey(workspaceRoot)}`
  }

  private getTaskMemoryId(userTask: string, workspaceRoot: string): string {
    return `task:${this.textHelper.hashKey(`${workspaceRoot}\n${this.textHelper.normalizeTaskKey(userTask)}`)}`
  }
}

export { CodingMemoryPersistence }
export { CodingMemoryPersistence as AgentCodingMemoryPersistenceHelper }
