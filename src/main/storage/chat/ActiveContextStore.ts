import { existsSync, rmSync } from 'node:fs'
import { readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'

import {
  writeJsonFileAtomically,
  writeJsonFileAtomicallySync,
} from '@velaros/core/utils/FilePersistence'

import { AppError } from '@shared/error'
import type {
  ActiveContextApplyGovernanceDecisionInput,
  ActiveContextArchiveFilter,
  ActiveContextArtifact,
  ActiveContextArtifactKind,
  ActiveContextArtifactScope,
  ActiveContextArtifactStatus,
  ActiveContextGovernanceAction,
  ActiveContextGovernanceApplyResult,
  ActiveContextGovernanceDecision,
  ActiveContextGovernanceOptions,
  ActiveContextGovernanceReport,
  ActiveContextGovernanceSeverity,
  ActiveContextGovernanceSuggestion,
  ActiveContextListOptions,
  ActiveContextUpsertInput,
} from '@shared/types'

import { AppRuntimeConfig } from '../../config/AppRuntimeConfig'
import { storagePathService } from '../core/PathService'

const activeContextStoreFile = AppRuntimeConfig.activeContext.storage
const activeContextGovernanceDefaults = AppRuntimeConfig.activeContext.governance

interface StoredActiveContextFile {
  version: typeof activeContextStoreFile.schemaVersion
  savedAt: number
  artifacts: ActiveContextArtifact[]
}

interface ActiveContextGovernanceDecisionRecord {
  suggestionId: string
  action: ActiveContextGovernanceAction
  decision: ActiveContextGovernanceDecision
  decidedAt: number
  reason?: LooseOptional<string>
}

/**
 * 活动上下文持久化存储。
 *
 * 聊天记录仍然是可见对话源；这里负责保存需要跨上下文压缩保留的运行时状态，
 * 包括仍需注入后续轮次的计划、决策和需求，直到它们被完成或归档。
 */
class ActiveContextStore {
  private readonly log = Log.tag('ActiveContextStore')

  /** 读取指定会话当前可用的活动上下文条目，并按查询条件过滤。 */
  public async listActive(
    sessionId: string,
    options: ActiveContextListOptions = {}
  ): Promise<ActiveContextArtifact[]> {
    const artifacts = await this.loadArtifacts(sessionId)
    return this.filterArtifacts(artifacts, options)
  }

  /** 新增或覆盖会话活动上下文条目，保持同一职责条目的稳定标识。 */
  public async upsert(sessionId: string, input: ActiveContextUpsertInput): Promise<ActiveContextArtifact> {
    const normalizedSessionId = sessionId.trim()
    const artifacts = await this.loadArtifacts(normalizedSessionId)
    const now = Date.now()
    const id = this.resolveArtifactId(input, normalizedSessionId)
    const existingIndex = artifacts.findIndex((artifact) => artifact.id === id)
    const existing = existingIndex >= 0 ? artifacts[existingIndex] : null
    const artifact = this.normalizeArtifact(
      {
        id,
        kind: input.kind,
        scope: input.scope ?? existing?.scope ?? 'session',
        status: input.status ?? existing?.status ?? 'active',
        sessionId: normalizedSessionId,
        workspaceRoot: (<T,>(value: T) => (isPresent(value) ? value : null))(input.workspaceRoot ?? existing?.workspaceRoot),
        title: input.title,
        content: input.content,
        sourceMessageId: (<T,>(value: T) => (isPresent(value) ? value : null))(input.sourceMessageId ?? existing?.sourceMessageId),
        metadata: input.metadata ?? existing?.metadata ?? {},
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
      },
      normalizedSessionId
    )
    if (!artifact) {
      throw new AppError('VALIDATION', '活动上下文条目无效')
    }

    if (existingIndex >= 0) {
      artifacts[existingIndex] = artifact
    } else {
      artifacts.push(artifact)
    }

    await this.saveArtifacts(normalizedSessionId, artifacts)
    return artifact
  }

  /** 按过滤条件批量归档活动上下文，并返回本次归档的条目。 */
  public async archive(
    sessionId: string,
    filter: ActiveContextArchiveFilter
  ): Promise<ActiveContextArtifact[]> {
    const normalizedSessionId = sessionId.trim()
    const artifacts = await this.loadArtifacts(normalizedSessionId)
    const now = Date.now()
    const archived: ActiveContextArtifact[] = []
    const nextArtifacts = artifacts.map((artifact) => {
      if (artifact.status !== 'active' || !this.matchesArchiveFilter(artifact, filter)) {
        return artifact
      }

      const nextArtifact = {
        ...artifact,
        status: 'archived' as ActiveContextArtifactStatus,
        updatedAt: now,
      }
      archived.push(nextArtifact)
      return nextArtifact
    })

    if (!archived.isEmpty) {
      await this.saveArtifacts(normalizedSessionId, nextArtifacts)
    }

    return archived
  }

  /** 评估活动上下文治理状态，生成清理、完成或复核建议。 */
  public async assessGovernance(
    sessionId: string,
    options: ActiveContextGovernanceOptions = {}
  ): Promise<ActiveContextGovernanceReport> {
    const normalizedSessionId = sessionId.trim()
    const now = typeof options.now === 'number' && Number.isFinite(options.now)
      ? options.now
      : Date.now()
    const maxActiveArtifacts =
      typeof options.maxActiveArtifacts === 'number' && options.maxActiveArtifacts > 0
        ? Math.floor(options.maxActiveArtifacts)
        : activeContextGovernanceDefaults.maxActiveArtifacts
    const staleAfterMs =
      typeof options.staleAfterMs === 'number' && options.staleAfterMs > 0
        ? options.staleAfterMs
        : activeContextGovernanceDefaults.staleAfterMs
    const completedArchiveAfterMs =
      typeof options.completedArchiveAfterMs === 'number' && options.completedArchiveAfterMs > 0
        ? options.completedArchiveAfterMs
        : activeContextGovernanceDefaults.completedArchiveAfterMs
    const workspaceRoot = options.workspaceRoot?.trim() || null
    const artifacts = await this.loadArtifacts(normalizedSessionId)
    const activeArtifacts = artifacts.filter((artifact) => artifact.status === 'active')
    const completedArtifacts = artifacts.filter((artifact) => artifact.status === 'completed')
    const archivedArtifacts = artifacts.filter((artifact) => artifact.status === 'archived')
    const suggestions = [
      ...this.suggestCompletedArchive(completedArtifacts, now, completedArchiveAfterMs),
      ...this.suggestDuplicateCleanup(activeArtifacts, now),
      ...this.suggestActiveCleanup(activeArtifacts, {
        now,
        staleAfterMs,
        maxActiveArtifacts,
        workspaceRoot,
      }),
    ]
      .filter((suggestion) => {
        const artifact = artifacts.find((item) => item.id === suggestion.artifactId)
        return artifact ? !this.isGovernanceSuggestionSuppressed(artifact, suggestion, now) : true
      })
      .sort((left, right) => {
        if (right.score !== left.score) {
          return right.score - left.score
        }
        return right.ageMs - left.ageMs
      })

    return {
      sessionId: normalizedSessionId,
      generatedAt: now,
      activeCount: activeArtifacts.length,
      completedCount: completedArtifacts.length,
      archivedCount: archivedArtifacts.length,
      maxActiveArtifacts,
      suggestions,
      summary: this.buildGovernanceSummary(activeArtifacts.length, suggestions),
    }
  }

  /** 应用治理建议的用户决策，并返回更新后的条目和治理报告。 */
  public async applyGovernanceDecision(
    sessionId: string,
    input: ActiveContextApplyGovernanceDecisionInput,
    options: ActiveContextGovernanceOptions = {}
  ): Promise<ActiveContextGovernanceApplyResult> {
    const normalizedSessionId = sessionId.trim()
    const now = Date.now()
    const artifacts = await this.loadArtifacts(normalizedSessionId)
    const index = artifacts.findIndex((artifact) => artifact.id === input.artifactId)
    const action = this.normalizeGovernanceAction(input.action)
    const decision = this.normalizeGovernanceDecision(input.decision)

    if (index < 0 || !action || !decision) {
      return {
        artifact: null,
        report: await this.assessGovernance(normalizedSessionId, options),
      }
    }

    const artifact = artifacts[index]
    const decisionRecord: ActiveContextGovernanceDecisionRecord = {
      suggestionId: input.suggestionId.trim(),
      action,
      decision,
      decidedAt: now,
      reason: input.reason?.trim() || null,
    }
    const nextArtifact = this.applyGovernanceDecisionToArtifact(
      artifact,
      decisionRecord,
      now
    )
    artifacts[index] = nextArtifact
    await this.saveArtifacts(normalizedSessionId, artifacts)

    return {
      artifact: nextArtifact,
      report: await this.assessGovernance(normalizedSessionId, options),
    }
  }

  /** 删除指定会话的活动上下文持久化文件。 */
  public async deleteSession(sessionId: string): Promise<void> {
    await rm(this.getFilePath(sessionId), { force: true })
  }

  /** 同步删除指定会话的活动上下文持久化文件，供关闭流程使用。 */
  public deleteSessionSync(sessionId: string): void {
    rmSync(this.getFilePath(sessionId), { force: true })
  }

  private async loadArtifacts(sessionId: string): Promise<ActiveContextArtifact[]> {
    const normalizedSessionId = sessionId.trim()
    if (!normalizedSessionId) {
      return []
    }

    const filePath = this.getFilePath(normalizedSessionId)
    if (!existsSync(filePath)) {
      return []
    }

    try {
      const raw = await readFile(filePath, 'utf-8')
      const parsed = JSON.parse(raw) as Partial<StoredActiveContextFile>
      if (parsed.version !== activeContextStoreFile.schemaVersion || !Array.isArray(parsed.artifacts)) {
        return []
      }

      return parsed.artifacts
        .map((artifact) => this.normalizeArtifact(artifact, normalizedSessionId))
        .filter((artifact): artifact is ActiveContextArtifact => !!artifact)
    } catch (error) {
      this.log.error('读取活动上下文失败', { error, sessionId: normalizedSessionId })
      return []
    }
  }

  private async saveArtifacts(
    sessionId: string,
    artifacts: ActiveContextArtifact[]
  ): Promise<void> {
    const filePath = this.getFilePath(sessionId)
    const normalizedArtifacts = artifacts
      .map((artifact) => this.normalizeArtifact(artifact, sessionId))
      .filter((artifact): artifact is ActiveContextArtifact => !!artifact)

    if (normalizedArtifacts.isEmpty) {
      await rm(filePath, { force: true })
      return
    }

    await writeJsonFileAtomically(filePath, {
      version: activeContextStoreFile.schemaVersion,
      savedAt: Date.now(),
      artifacts: normalizedArtifacts,
    } satisfies StoredActiveContextFile)
  }

  /** 同步保存活动上下文条目，供 beforeunload 等同步通道落盘。 */
  public saveArtifactsSync(sessionId: string, artifacts: ActiveContextArtifact[]): void {
    const filePath = this.getFilePath(sessionId)
    const normalizedArtifacts = artifacts
      .map((artifact) => this.normalizeArtifact(artifact, sessionId))
      .filter((artifact): artifact is ActiveContextArtifact => !!artifact)

    if (normalizedArtifacts.isEmpty) {
      rmSync(filePath, { force: true })
      return
    }

    writeJsonFileAtomicallySync(filePath, {
      version: activeContextStoreFile.schemaVersion,
      savedAt: Date.now(),
      artifacts: normalizedArtifacts,
    } satisfies StoredActiveContextFile)
  }

  private normalizeArtifact(
    artifact: LooseOptional<Partial<ActiveContextArtifact>>,
    sessionId: string
  ): Nullable<ActiveContextArtifact> {
    if (!artifact || typeof artifact !== 'object') {
      return null
    }

    const id = typeof artifact.id === 'string' ? artifact.id.trim() : ''
    const kind = this.normalizeKind(artifact.kind)
    const scope = this.normalizeScope(artifact.scope)
    const status = this.normalizeStatus(artifact.status)
    const title = typeof artifact.title === 'string' ? artifact.title.trim() : ''
    const content = typeof artifact.content === 'string' ? artifact.content.trim() : ''

    if (!id || !kind || !scope || !status || !title || !content) {
      return null
    }

    return {
      id,
      kind,
      scope,
      status,
      sessionId,
      workspaceRoot:
        typeof artifact.workspaceRoot === 'string' && artifact.workspaceRoot.trim()
          ? artifact.workspaceRoot.trim()
          : null,
      title,
      content,
      sourceMessageId:
        typeof artifact.sourceMessageId === 'string' && artifact.sourceMessageId.trim()
          ? artifact.sourceMessageId.trim()
          : null,
      metadata:
        artifact.metadata &&
        typeof artifact.metadata === 'object' &&
        !Array.isArray(artifact.metadata)
          ? artifact.metadata
          : {},
      createdAt: this.normalizeTimestamp(artifact.createdAt),
      updatedAt: this.normalizeTimestamp(artifact.updatedAt),
    }
  }

  private filterArtifacts(
    artifacts: ActiveContextArtifact[],
    options: ActiveContextListOptions
  ): ActiveContextArtifact[] {
    const status = options.status ?? 'active'
    const kinds = new Set(options.kinds ?? [])
    const workspaceRoot = options.workspaceRoot?.trim() || null

    return artifacts
      .filter((artifact) => status === 'all' || artifact.status === status)
      .filter((artifact) => !kinds.size || kinds.has(artifact.kind))
      .filter((artifact) => {
        if (!workspaceRoot || artifact.scope !== 'workspace') {
          return true
        }
        return artifact.workspaceRoot === workspaceRoot
      })
      .sort((left, right) => left.createdAt - right.createdAt)
  }

  private matchesArchiveFilter(
    artifact: ActiveContextArtifact,
    filter: ActiveContextArchiveFilter
  ): boolean {
    const ids = new Set(filter.ids?.map((id) => id.trim()).filter(Boolean) ?? [])
    const kinds = new Set(filter.kinds ?? [])
    const workspaceRoot = filter.workspaceRoot?.trim() || null

    if (ids.size && !ids.has(artifact.id)) {
      return false
    }
    if (kinds.size && !kinds.has(artifact.kind)) {
      return false
    }
    if (workspaceRoot && artifact.workspaceRoot !== workspaceRoot) {
      return false
    }

    return ids.size > 0 || kinds.size > 0 || !!workspaceRoot
  }

  private suggestCompletedArchive(
    artifacts: ActiveContextArtifact[],
    now: number,
    completedArchiveAfterMs: number
  ): ActiveContextGovernanceSuggestion[] {
    return artifacts
      .filter((artifact) => now - artifact.updatedAt >= completedArchiveAfterMs)
      .map((artifact) =>
        this.createGovernanceSuggestion({
          artifact,
          now,
          action: 'suggest-archive',
          severity: 'low',
          score: 0.65,
          reason:
            '已完成的活动上下文超过归档宽限期；请在用户或工具确认后再归档。',
          metadata: {
            completedArchiveAfterMs,
          },
        })
      )
  }

  private suggestDuplicateCleanup(
    artifacts: ActiveContextArtifact[],
    now: number
  ): ActiveContextGovernanceSuggestion[] {
    const groups = new Map<string, ActiveContextArtifact[]>()
    for (const artifact of artifacts) {
      const key = [
        artifact.kind,
        artifact.scope,
        artifact.workspaceRoot ?? '',
        artifact.title.toLowerCase(),
      ].join(':')
      groups.set(key, [...(groups.get(key) ?? []), artifact])
    }

    return [...groups.values()].flatMap((group) => {
      if (group.length <= 1) {
        return []
      }

      const [latest, ...older] = group
        .map((artifact, index) => ({ artifact, index }))
        .sort((left, right) => {
          const updatedDelta = right.artifact.updatedAt - left.artifact.updatedAt
          if (updatedDelta !== 0) {
            return updatedDelta
          }

          const createdDelta = right.artifact.createdAt - left.artifact.createdAt
          if (createdDelta !== 0) {
            return createdDelta
          }

          return right.index - left.index
        })
      return older.map(({ artifact }) =>
        this.createGovernanceSuggestion({
          artifact,
          now,
          action: 'suggest-archive',
          severity: 'medium',
          score: 0.78,
          reason:
            '存在类型、作用域、工作区和标题相同的更新条目；复核后归档较旧重复项。',
          metadata: {
            newerArtifactId: latest.artifact.id,
          },
        })
      )
    })
  }

  private suggestActiveCleanup(
    artifacts: ActiveContextArtifact[],
    options: {
      now: number
      staleAfterMs: number
      maxActiveArtifacts: number
      workspaceRoot: Nullable<string>
    }
  ): ActiveContextGovernanceSuggestion[] {
    const suggestions: ActiveContextGovernanceSuggestion[] = []
    const overflowCount = Math.max(artifacts.length - options.maxActiveArtifacts, 0)
    const overflowIds = new Set(
      [...artifacts]
        .sort((left, right) => left.updatedAt - right.updatedAt)
        .slice(0, overflowCount)
        .map((artifact) => artifact.id)
    )

    for (const artifact of artifacts) {
      const inactiveMs = options.now - artifact.updatedAt
      if (artifact.kind === 'plan' && this.looksLikeCompletedPlan(artifact.content)) {
        suggestions.push(
          this.createGovernanceSuggestion({
            artifact,
            now: options.now,
            action: 'suggest-complete',
            severity: 'medium',
            score: 0.86,
            reason:
              '计划内容看起来已经完成；确认仍符合用户意图后再标记完成。',
          })
        )
        continue
      }

      if (
        artifact.scope === 'workspace' &&
        options.workspaceRoot &&
        artifact.workspaceRoot &&
        artifact.workspaceRoot !== options.workspaceRoot
      ) {
        suggestions.push(
          this.createGovernanceSuggestion({
            artifact,
            now: options.now,
            action: 'review',
            severity: 'medium',
            score: 0.72,
            reason:
              '工作区作用域的活动上下文属于另一个活动工作区；注入当前运行前需要复核。',
            metadata: {
              activeWorkspaceRoot: options.workspaceRoot,
            },
          })
        )
        continue
      }

      if (overflowIds.has(artifact.id)) {
        suggestions.push(
          this.createGovernanceSuggestion({
            artifact,
            now: options.now,
            action: artifact.kind === 'plan' ? 'review' : 'suggest-archive',
            severity: 'medium',
            score: 0.68,
            reason:
              '活动上下文数量超过配置预算；需要复核较旧条目，避免活动上下文本身变成新的污染源。',
            metadata: {
              maxActiveArtifacts: options.maxActiveArtifacts,
            },
          })
        )
        continue
      }

      if (inactiveMs >= options.staleAfterMs) {
        suggestions.push(
          this.createGovernanceSuggestion({
            artifact,
            now: options.now,
            action: artifact.kind === 'requirement' ? 'review' : 'suggest-archive',
            severity: artifact.kind === 'requirement' ? 'low' : 'medium',
            score: artifact.kind === 'requirement' ? 0.48 : 0.62,
            reason:
              '活动上下文已超过过期阈值未更新；继续固定前需要复核用户意图是否漂移。',
            metadata: {
              staleAfterMs: options.staleAfterMs,
            },
          })
        )
      }
    }

    return suggestions
  }

  private createGovernanceSuggestion(input: {
    artifact: ActiveContextArtifact
    now: number
    action: ActiveContextGovernanceSuggestion['action']
    severity: ActiveContextGovernanceSeverity
    score: number
    reason: string
    metadata?: Record<string, unknown>
  }): ActiveContextGovernanceSuggestion {
    const suggestionId = this.createGovernanceSuggestionId(input.artifact.id, input.action)
    return {
      id: suggestionId,
      artifactId: input.artifact.id,
      kind: input.artifact.kind,
      status: input.artifact.status,
      title: input.artifact.title,
      action: input.action,
      severity: input.severity,
      score: input.score,
      reason: input.reason,
      ageMs: Math.max(input.now - input.artifact.createdAt, 0),
      inactiveMs: Math.max(input.now - input.artifact.updatedAt, 0),
      metadata: input.metadata,
    }
  }

  private createGovernanceSuggestionId(
    artifactId: string,
    action: ActiveContextGovernanceAction
  ): string {
    return `${artifactId}:${action}`
  }

  private applyGovernanceDecisionToArtifact(
    artifact: ActiveContextArtifact,
    decision: ActiveContextGovernanceDecisionRecord,
    now: number
  ): ActiveContextArtifact {
    const metadata = {
      ...artifact.metadata,
      contextGovernanceDecisions: this.appendGovernanceDecision(artifact, decision),
    }

    if (decision.decision === 'accept') {
      if (decision.action === 'suggest-archive') {
        return {
          ...artifact,
          status: 'archived',
          metadata,
          updatedAt: now,
        }
      }

      if (decision.action === 'suggest-complete') {
        return {
          ...artifact,
          status: 'completed',
          metadata,
          updatedAt: now,
        }
      }
    }

    return {
      ...artifact,
      metadata,
      updatedAt: now,
    }
  }

  private appendGovernanceDecision(
    artifact: ActiveContextArtifact,
    decision: ActiveContextGovernanceDecisionRecord
  ): ActiveContextGovernanceDecisionRecord[] {
    return [...this.getGovernanceDecisionRecords(artifact), decision]
      .filter((record) => !!record.suggestionId && !!record.action && !!record.decision)
      .slice(-activeContextGovernanceDefaults.maxDecisionRecords)
  }

  private isGovernanceSuggestionSuppressed(
    artifact: ActiveContextArtifact,
    suggestion: ActiveContextGovernanceSuggestion,
    now: number
  ): boolean {
    return this.getGovernanceDecisionRecords(artifact).some((record) => {
      if (record.suggestionId !== suggestion.id || record.action !== suggestion.action) {
        return false
      }

      if (record.decision === 'reject') {
        return true
      }

      if (record.decision === 'ignore' || record.decision === 'accept') {
        return now - record.decidedAt < activeContextGovernanceDefaults.ignoreTtlMs
      }

      return false
    })
  }

  private getGovernanceDecisionRecords(
    artifact: ActiveContextArtifact
  ): ActiveContextGovernanceDecisionRecord[] {
    const raw = artifact.metadata?.contextGovernanceDecisions
    if (!Array.isArray(raw)) {
      return []
    }

    const records: ActiveContextGovernanceDecisionRecord[] = []
    for (const entry of raw) {
      if (!entry || typeof entry !== 'object') {
        continue
      }

      const suggestionId = Reflect.get(entry, 'suggestionId')
      const action = Reflect.get(entry, 'action')
      const decision = Reflect.get(entry, 'decision')
      const decidedAt = Reflect.get(entry, 'decidedAt')
      const reason = Reflect.get(entry, 'reason')
      const normalizedAction = this.normalizeGovernanceAction(action)
      const normalizedDecision = this.normalizeGovernanceDecision(decision)
      if (
        typeof suggestionId !== 'string' ||
        !normalizedAction ||
        !normalizedDecision ||
        typeof decidedAt !== 'number' ||
        !Number.isFinite(decidedAt)
      ) {
        continue
      }

      records.push({
        suggestionId,
        action: normalizedAction,
        decision: normalizedDecision,
        decidedAt,
        reason: typeof reason === 'string' ? reason : null,
      })
    }

    return records
  }

  private looksLikeCompletedPlan(content: string): boolean {
    const lines = content
      .split('\n')
      .map((line) => line.trim().toLowerCase())
      .filter(Boolean)
    const statusLines = lines.filter((line) => /^\d+\.\s*\[/.test(line) || line.includes(']'))
    if (statusLines.isEmpty) {
      return false
    }

    const doneCount = statusLines.filter((line) =>
      /\[(completed|complete|done|verified|通过|完成|已完成)\]/i.test(line)
    ).length
    const activeCount = statusLines.filter((line) =>
      /\[(pending|running|in_progress|in-progress|todo|待办|进行中|未完成)\]/i.test(line)
    ).length
    return doneCount > 0 && activeCount === 0 && doneCount === statusLines.length
  }

  private buildGovernanceSummary(
    activeCount: number,
    suggestions: ActiveContextGovernanceSuggestion[]
  ): string {
    if (suggestions.isEmpty) {
      return activeCount
        ? '活动上下文条目仍在治理预算内。'
        : '没有活动上下文条目。'
    }

    const archiveCount = suggestions.filter((item) => item.action === 'suggest-archive').length
    const completeCount = suggestions.filter((item) => item.action === 'suggest-complete').length
    const reviewCount = suggestions.filter((item) => item.action === 'review').length
    return [
      `${suggestions.length} 条治理建议。`,
      archiveCount ? `${archiveCount} 个归档候选。` : null,
      completeCount ? `${completeCount} 个完成候选。` : null,
      reviewCount ? `${reviewCount} 个复核候选。` : null,
    ].filter((item): item is string => !!item).join(' ')
  }

  private resolveArtifactId(input: ActiveContextUpsertInput, sessionId: string): string {
    const explicitId = input.id?.trim()
    if (explicitId) {
      return explicitId
    }

    const scope = input.scope ?? 'session'
    const workspaceKey = input.workspaceRoot?.trim() ? this.slugify(input.workspaceRoot) : 'session'
    return `${input.kind}:${scope}:${scope === 'workspace' ? workspaceKey : sessionId}`
  }

  private getFilePath(sessionId: string): string {
    return join(storagePathService.getSessionWorkspaceDir(sessionId.trim()), activeContextStoreFile.fileName)
  }

  private normalizeKind(kind: unknown): Nullable<ActiveContextArtifactKind> {
    return kind === 'plan' || kind === 'decision' || kind === 'requirement' ? kind : null
  }

  private normalizeScope(scope: unknown): Nullable<ActiveContextArtifactScope> {
    return scope === 'session' || scope === 'workspace' ? scope : null
  }

  private normalizeStatus(status: unknown): Nullable<ActiveContextArtifactStatus> {
    return status === 'active' || status === 'completed' || status === 'archived' ? status : null
  }

  private normalizeGovernanceAction(value: unknown): Nullable<ActiveContextGovernanceAction> {
    return value === 'keep' ||
      value === 'suggest-complete' ||
      value === 'suggest-archive' ||
      value === 'review'
      ? value
      : null
  }

  private normalizeGovernanceDecision(value: unknown): Nullable<ActiveContextGovernanceDecision> {
    return value === 'accept' || value === 'reject' || value === 'ignore' ? value : null
  }

  private normalizeTimestamp(value: unknown): number {
    return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : Date.now()
  }

  private slugify(value: string): string {
    return value
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 64)
  }
}

export { ActiveContextStore }
