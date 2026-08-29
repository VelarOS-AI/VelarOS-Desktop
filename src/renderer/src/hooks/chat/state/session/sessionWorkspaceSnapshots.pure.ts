import type { ProjectCheckpointSnapshot } from '@velaros/ipc'

import type { ChatSession } from '../../runtime/models/chatTypes'

interface EvictedWorkspaceSnapshot {
  checkpointId: string
  snapshot: ProjectCheckpointSnapshot
}

export function collectSessionWorkspaceSnapshots(session: ChatSession): EvictedWorkspaceSnapshot[] {
  return session.checkpoints.checkpoints.map((checkpoint) => ({
    checkpointId: checkpoint.id,
    snapshot: checkpoint.workspaceSnapshot,
  }))
}
