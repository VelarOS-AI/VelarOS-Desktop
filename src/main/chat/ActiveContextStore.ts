import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { mkdir, readFile, rename, rm, unlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

import type {
  ActiveContextArchiveFilter,
  ActiveContextArtifact,
  ActiveContextArtifactKind,
  ActiveContextArtifactScope,
  ActiveContextArtifactStatus,
  ActiveContextListOptions,
  ActiveContextUpsertInput,
} from '@shared/types'

import { storagePathService } from '../storage/core/PathService'

const ACTIVE_CONTEXT_FILE = 'active-context-v1.json'
const ACTIVE_CONTEXT_VERSION = 1

interface StoredActiveContextFile {
  version: typeof ACTIVE_CONTEXT_VERSION
  savedAt: number
  artifacts: ActiveContextArtifact[]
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
      if (parsed.version !== ACTIVE_CONTEXT_VERSION || !Array.isArray(parsed.artifacts)) {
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
          version: ACTIVE_CONTEXT_VERSION,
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
          version: ACTIVE_CONTEXT_VERSION,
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
    return join(storagePathService.getSessionWorkspaceDir(sessionId.trim()), ACTIVE_CONTEXT_FILE)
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
