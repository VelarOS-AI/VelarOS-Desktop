import { isPresent } from '@velaros-ai/core'
import type { WorkspaceCheckpointSnapshot } from '@velaros-ai/core/types'

import type {
  ChatSession,
  ConversationBranchState,
} from '../../runtime/models/chatTypes'

export interface EvictedWorkspaceSnapshot {
  checkpointId: string
  snapshot: WorkspaceCheckpointSnapshot
}

function collectLegacyBranchWorkspaceSnapshots(
  state: ConversationBranchState
): EvictedWorkspaceSnapshot[] {
  const entries: EvictedWorkspaceSnapshot[] = []
  if (isPresent(state.workspaceCheckpointId)) {
    entries.push({ checkpointId: state.workspaceCheckpointId, snapshot: state.workspaceSnapshot })
  }
  if (isPresent(state.headSnapshot?.workspaceCheckpointId)) {
    entries.push({
      checkpointId: state.headSnapshot.workspaceCheckpointId,
      snapshot: state.headSnapshot.workspaceSnapshot,
    })
  }
  for (const checkpoint of state.checkpoints.checkpoints) {
    entries.push({ checkpointId: checkpoint.id, snapshot: checkpoint.workspaceSnapshot })
  }
  return entries
}

export function collectSessionWorkspaceSnapshots(session: ChatSession): EvictedWorkspaceSnapshot[] {
  const entries: EvictedWorkspaceSnapshot[] = []
  for (const checkpoint of session.checkpoints.checkpoints) {
    entries.push({ checkpointId: checkpoint.id, snapshot: checkpoint.workspaceSnapshot })
  }
  if (isPresent(session.headSnapshot?.workspaceCheckpointId)) {
    entries.push({
      checkpointId: session.headSnapshot.workspaceCheckpointId,
      snapshot: session.headSnapshot.workspaceSnapshot,
    })
  }
  for (const branch of session.branches) {
    if (isPresent(branch.state)) {
      entries.push(...collectLegacyBranchWorkspaceSnapshots(branch.state))
    }
  }
  return entries
}
