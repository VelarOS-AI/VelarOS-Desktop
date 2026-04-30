import { randomUUID } from 'crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'fs'
import { dirname } from 'path'
import type {
  SystemFileChangePreviewResult,
  WorkspaceFileChangeDescriptor,
} from '@shared/types'

interface StoredWorkspaceFileChangeSnapshots {
  version: 1
  savedAt: number
  snapshots: WorkspaceFileChangeSnapshot[]
}

interface WorkspaceFileChangeSnapshot {
  changeId: string
  path: string
  created: boolean
  beforeContent: string
  afterContent: string
  capturedAt: number
  rolledBackAt: number | null
}

class WorkspaceFileChangeStore {
  private readonly snapshots = new Map<string, WorkspaceFileChangeSnapshot>()
  private readonly maxSnapshots = 240

  constructor(private readonly storageFilePath: string | null = null) {
    this.load()
  }

  capture(input: {
    path: string
    created: boolean
    beforeContent: string
    afterContent: string
  }): WorkspaceFileChangeDescriptor {
    const changeId = randomUUID()

    this.snapshots.set(changeId, {
      changeId,
      path: input.path,
      created: input.created,
      beforeContent: input.beforeContent,
      afterContent: input.afterContent,
      capturedAt: Date.now(),
      rolledBackAt: null,
    })
    this.trim()
    this.persist()

    return {
      changeId,
      path: input.path,
      created: input.created,
    }
  }

  getPreview(changeId: string): SystemFileChangePreviewResult | null {
    const snapshot = this.snapshots.get(changeId)
    if (!snapshot) {
      return null
    }

    return {
      changeId: snapshot.changeId,
      path: snapshot.path,
      created: snapshot.created,
      rolledBack: snapshot.rolledBackAt !== null,
      beforeContent: snapshot.beforeContent,
      afterContent: snapshot.afterContent,
    }
  }

  getSnapshot(changeId: string): WorkspaceFileChangeSnapshot | null {
    return this.snapshots.get(changeId) ?? null
  }

  markRolledBack(changeId: string): WorkspaceFileChangeSnapshot | null {
    const snapshot = this.getSnapshot(changeId)
    if (!snapshot) {
      return null
    }

    snapshot.rolledBackAt = snapshot.rolledBackAt ?? Date.now()
    this.persist()
    return snapshot
  }

  markRestored(changeId: string): WorkspaceFileChangeSnapshot | null {
    const snapshot = this.getSnapshot(changeId)
    if (!snapshot) {
      return null
    }

    snapshot.rolledBackAt = null
    this.persist()
    return snapshot
  }

  private load(): void {
    if (!this.storageFilePath || !existsSync(this.storageFilePath)) {
      return
    }

    try {
      const raw = readFileSync(this.storageFilePath, 'utf-8')
      const parsed = JSON.parse(raw) as Partial<StoredWorkspaceFileChangeSnapshots>

      if (parsed.version !== 1 || !Array.isArray(parsed.snapshots)) {
        return
      }

      parsed.snapshots
        .flatMap((snapshot) => this.normalizeSnapshot(snapshot))
        .sort((left, right) => left.capturedAt - right.capturedAt)
        .forEach((snapshot) => {
          this.snapshots.set(snapshot.changeId, snapshot)
        })

      this.trim()
    } catch {
      this.snapshots.clear()
    }
  }

  private normalizeSnapshot(value: unknown): WorkspaceFileChangeSnapshot[] {
    if (!value || typeof value !== 'object') {
      return []
    }

    const record = value as Record<string, unknown>
    const changeId = record.changeId
    const path = record.path
    const created = record.created
    const beforeContent = record.beforeContent
    const afterContent = record.afterContent
    const capturedAt = record.capturedAt
    const rolledBackAt = record.rolledBackAt

    if (
      typeof changeId !== 'string' ||
      !changeId.trim() ||
      typeof path !== 'string' ||
      !path.trim() ||
      typeof created !== 'boolean' ||
      typeof beforeContent !== 'string' ||
      typeof afterContent !== 'string'
    ) {
      return []
    }

    return [
      {
        changeId,
        path,
        created,
        beforeContent,
        afterContent,
        capturedAt:
          typeof capturedAt === 'number' && Number.isFinite(capturedAt) ? capturedAt : Date.now(),
        rolledBackAt:
          typeof rolledBackAt === 'number' && Number.isFinite(rolledBackAt) ? rolledBackAt : null,
      },
    ]
  }

  private persist(): void {
    if (!this.storageFilePath) {
      return
    }

    try {
      mkdirSync(dirname(this.storageFilePath), { recursive: true })
      const tempPath = `${this.storageFilePath}.tmp`
      writeFileSync(
        tempPath,
        JSON.stringify({
          version: 1,
          savedAt: Date.now(),
          snapshots: [...this.snapshots.values()],
        } satisfies StoredWorkspaceFileChangeSnapshots),
        'utf-8'
      )
      renameSync(tempPath, this.storageFilePath)
    } catch {
      // Keep the in-memory snapshot usable even if disk persistence is unavailable.
    }
  }

  private trim(): void {
    while (this.snapshots.size > this.maxSnapshots) {
      const oldestKey = this.snapshots.keys().next().value
      if (!oldestKey) {
        break
      }

      this.snapshots.delete(oldestKey)
    }
  }
}

export { WorkspaceFileChangeStore }
