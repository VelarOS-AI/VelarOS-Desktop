import { randomUUID } from 'crypto'
import type {
  SystemFileChangePreviewResult,
  WorkspaceFileChangeDescriptor,
} from '@shared/types'

interface WorkspaceFileChangeSnapshot {
  changeId: string
  path: string
  created: boolean
  beforeContent: string
  afterContent: string
  rolledBackAt: number | null
}

class WorkspaceFileChangeStore {
  private readonly snapshots = new Map<string, WorkspaceFileChangeSnapshot>()
  private readonly maxSnapshots = 240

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
      rolledBackAt: null,
    })
    this.trim()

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
    return snapshot
  }

  markRestored(changeId: string): WorkspaceFileChangeSnapshot | null {
    const snapshot = this.getSnapshot(changeId)
    if (!snapshot) {
      return null
    }

    snapshot.rolledBackAt = null
    return snapshot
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
