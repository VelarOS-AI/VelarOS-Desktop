import { isEmpty,Log } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { Result } from '@velaros-ai/core/result'
import type {
  SystemCaptureWorkspaceCheckpointResult,
  SystemDiffWorkspaceCheckpointResult,
  WorkspaceCheckpointSnapshot,
} from '@velaros-ai/core/types'

import { rendererIpc } from '@/ipc'

/**
 * 线性回退的工作区快照副作用层（包 IPC，原地多根）。
 *
 * 捕获失败不应阻断对话——上层据此退化为「仅对话」（snapshot.roots 为空）。
 * 还原 / 删除按多根快照逐仓库原地操作；不建 worktree、不切活动根。
 */

const EmptySnapshot: WorkspaceCheckpointSnapshot = { roots: [] }

export async function captureWorkspaceCheckpoint(input: {
  sessionId: string
  checkpointId: string
  label: string
  rootPath?: LooseOptional<string>
}): Promise<SystemCaptureWorkspaceCheckpointResult> {
  try {
    return Result.unwrap(await rendererIpc.workspace.captureWorkspaceCheckpoint(input))
  } catch (error) {
    Log.tag('chatCheckpointEffects').warn('capture workspace checkpoint failed', {
      sessionId: input.sessionId,
      checkpointId: input.checkpointId,
      error: String(error),
    })
    return { checkpointId: input.checkpointId, snapshot: EmptySnapshot, supported: false }
  }
}

export async function restoreWorkspaceCheckpoint(
  sessionId: string,
  snapshot: WorkspaceCheckpointSnapshot
): Promise<boolean> {
  if (isEmpty(snapshot.roots)) return false
  const result = Result.unwrap(
    await rendererIpc.workspace.restoreWorkspaceCheckpoint({ sessionId, snapshot })
  )
  if ((result.failedRoots?.length ?? 0) > 0) {
    throw new AppError(
      'VALIDATION',
      `工作区检查点只还原了 ${result.restoredRoots}/${snapshot.roots.length} 个根。`,
      undefined,
      { failedRoots: result.failedRoots }
    )
  }
  return result.restored
}

export async function diffWorkspaceCheckpoint(input: {
  sessionId: string
  before: WorkspaceCheckpointSnapshot
  after: WorkspaceCheckpointSnapshot
}): Promise<SystemDiffWorkspaceCheckpointResult> {
  return Result.unwrap(await rendererIpc.workspace.diffWorkspaceCheckpoint(input))
}

export async function deleteWorkspaceCheckpoints(
  sessionId: string,
  entries: Array<{ checkpointId: string; snapshot: WorkspaceCheckpointSnapshot }>
): Promise<void> {
  for (const entry of entries) {
    if (isEmpty(entry.snapshot.roots)) {
      continue
    }
    try {
      Result.unwrap(
        await rendererIpc.workspace.deleteWorkspaceCheckpoint({
          sessionId,
          checkpointId: entry.checkpointId,
          snapshot: entry.snapshot,
        })
      )
    } catch (error) {
      // 清理失败按幂等处理：底层 git ref 残留不影响功能，仅占用少量对象。
      Log.tag('chatCheckpointEffects').debug('delete workspace checkpoint skipped', {
        sessionId,
        checkpointId: entry.checkpointId,
        error: String(error),
      })
    }
  }
}
