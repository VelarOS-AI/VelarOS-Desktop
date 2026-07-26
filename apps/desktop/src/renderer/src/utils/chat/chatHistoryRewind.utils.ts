import { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import { isRootBoundSpace } from '@components/business/workspace/workspaceSpaceDescriptors'

export interface HistoryMessageRewindContext {
  hasWorkspaceCheckpoint: boolean
}

export interface HistoryMessageRewindOptions {
  restoreFiles?: boolean
}

export interface HistoryMessageRewindFileEffects {
  restoreCheckpoint: boolean
  rollbackFileChanges: boolean
}

export function resolveHistoryMessageRewindFileEffects(
  session: { space?: WorkspaceSpaceKind },
  context: HistoryMessageRewindContext,
  options?: HistoryMessageRewindOptions
): HistoryMessageRewindFileEffects {
  const space = session.space ?? WorkspaceSpaceKind.System

  // 文件级回退能力只属于绑定项目根的空间（binding=root，查 descriptor）。
  if (!isRootBoundSpace(space) || !options?.restoreFiles) return {
      restoreCheckpoint: false,
      rollbackFileChanges: false,
    }

  return {
    restoreCheckpoint: context.hasWorkspaceCheckpoint,
    rollbackFileChanges: !context.hasWorkspaceCheckpoint,
  }
}
