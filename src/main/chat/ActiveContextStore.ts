import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { mkdir, readFile, rename, rm, unlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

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

import { AppRuntimeConfig } from '../config/AppRuntimeConfig'
import { storagePathService } from '../storage/core/PathService'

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
  reason?: string | null
}

/**
 * Persists session-scoped active context that must survive history compaction.
 *
 * Chat history remains the visible transcript; this store is the durable runtime state for
 * active plans, decisions, and requirements that should be injected every turn until retired.
 */
class ActiveContextStore {
  private readonly log = Log.tag('ActiveContextStore')

  async listActive(
    sessionId: string,
    options: ActiveContextListOptions = {}
  ): Promise<ActiveContextArtifact[]> {
    const artifacts = await this.loadArtifacts(sessionId)
    return this.filterArtifacts(artifacts, options)
  }

  async upsert(sessionId: string, input: ActiveContextUpsertInput): Promise<ActiveContextArtifact> {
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
        workspaceRoot: input.workspaceRoot ?? existing?.workspaceRoot ?? null,
        title: input.title,
        content: input.content,
        sourceMessageId: input.sourceMessageId ?? existing?.sourceMessageId ?? null,
        metadata: input.metadata ?? existing?.metadata ?? {},
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
      },
      normalizedSessionId
    )
    if (!artifact) {
      throw new Error('Invalid active context artifact')
    }

    if (existingIndex >= 0) {
      artifacts[existingIndex] = artifact
    } else {
      artifacts.push(artifact)
    }

    await this.saveArtifacts(normalizedSessionId, artifacts)
    return artifact
  }

  async archive(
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

    if (archived.length) {
      await this.saveArtifacts(normalizedSessionId, nextArtifacts)
    }

    return archived
  }

  async assessGovernance(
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

  async applyGovernanceDecision(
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

  async deleteSession(sessionId: string): Promise<void> {
    await rm(this.getFilePath(sessionId), { force: true })
  }

  deleteSessionSync(sessionId: string): void {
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
      this.log.error('failed to load active context', { error, sessionId: normalizedSessionId })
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

    if (!normalizedArtifacts.length) {
      await rm(filePath, { force: true })
      return
    }

    await mkdir(dirname(filePath), { recursive: true })
    const tmpPath = `${filePath}.tmp`
    try {
      await writeFile(
        tmpPath,
        JSON.stringify({
          version: activeContextStoreFile.schemaVersion,
          savedAt: Date.now(),
          artifacts: normalizedArtifacts,
        } satisfies StoredActiveContextFile),
        'utf-8'
      )
      await rename(tmpPath, filePath)
    } catch (error) {
      await unlink(tmpPath).catch(() => undefined)
      throw error
    }
  }

  saveArtifactsSync(sessionId: string, artifacts: ActiveContextArtifact[]): void {
    const filePath = this.getFilePath(sessionId)
    const normalizedArtifacts = artifacts
      .map((artifact) => this.normalizeArtifact(artifact, sessionId))
      .filter((artifact): artifact is ActiveContextArtifact => !!artifact)

    if (!normalizedArtifacts.length) {
      rmSync(filePath, { force: true })
      return
    }

    mkdirSync(dirname(filePath), { recursive: true })
    const tmpPath = `${filePath}.tmp`
    try {
      writeFileSync(
        tmpPath,
        JSON.stringify({
          version: activeContextStoreFile.schemaVersion,
          savedAt: Date.now(),
          artifacts: normalizedArtifacts,
        } satisfies StoredActiveContextFile),
        'utf-8'
      )
      renameSync(tmpPath, filePath)
    } catch (error) {
      rmSync(tmpPath, { force: true })
      throw error
    }
  }

  private normalizeArtifact(
    artifact: Partial<ActiveContextArtifact> | null | undefined,
    sessionId: string
  ): ActiveContextArtifact | null {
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
            'Completed active context has aged past the archive grace period. Archive only after user/tool confirmation.',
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
            'A newer active context artifact with the same kind, scope, workspace, and title exists. Review then archive the older duplicate.',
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
      workspaceRoot: string | null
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
              'Plan content appears complete. Mark completed only after confirming it still matches the user intent.',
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
              'Workspace-scoped active context belongs to a different active workspace. Review before injecting it into the current run.',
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
              'Active context count exceeds the configured budget. Older artifacts should be reviewed so active context does not become a new source of context pollution.',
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
              'Active context has not been updated past the stale threshold. Review for user-intent drift before keeping it pinned.',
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
    if (!statusLines.length) {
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
    if (!suggestions.length) {
      return activeCount
        ? 'Active context is within the governance budget.'
        : 'No active context artifacts.'
    }

    const archiveCount = suggestions.filter((item) => item.action === 'suggest-archive').length
    const completeCount = suggestions.filter((item) => item.action === 'suggest-complete').length
    const reviewCount = suggestions.filter((item) => item.action === 'review').length
    return [
      `${suggestions.length} governance suggestion(s).`,
      archiveCount ? `${archiveCount} archive candidate(s).` : null,
      completeCount ? `${completeCount} completion candidate(s).` : null,
      reviewCount ? `${reviewCount} review candidate(s).` : null,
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

  private normalizeKind(kind: unknown): ActiveContextArtifactKind | null {
    return kind === 'plan' || kind === 'decision' || kind === 'requirement' ? kind : null
  }

  private normalizeScope(scope: unknown): ActiveContextArtifactScope | null {
    return scope === 'session' || scope === 'workspace' ? scope : null
  }

  private normalizeStatus(status: unknown): ActiveContextArtifactStatus | null {
    return status === 'active' || status === 'completed' || status === 'archived' ? status : null
  }

  private normalizeGovernanceAction(value: unknown): ActiveContextGovernanceAction | null {
    return value === 'keep' ||
      value === 'suggest-complete' ||
      value === 'suggest-archive' ||
      value === 'review'
      ? value
      : null
  }

  private normalizeGovernanceDecision(value: unknown): ActiveContextGovernanceDecision | null {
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
