import { Result } from '@shared/result'
import type { SystemCaptureWorkspaceCheckpointResult, WorkspaceCheckpointRef } from '@shared/types'
import { rendererIpc } from '@/ipc'

/**
 * 会话级时间旅行的工作区快照副作用层（包 IPC）。
 *
 * 捕获失败不应阻断对话——上层据此退化为「仅对话时间旅行」（workspaceRef = unsupported）。
 */

export async function captureWorkspaceCheckpoint(input: {
  sessionId: string
  checkpointId: string
  label: string
}): Promise<SystemCaptureWorkspaceCheckpointResult> {
  try {
    return Result.unwrap(await rendererIpc.workspace.captureWorkspaceCheckpoint(input))
  } catch (error) {
    Log.tag('chatCheckpointEffects').warn('capture workspace checkpoint failed', {
      sessionId: input.sessionId,
      checkpointId: input.checkpointId,
      error: String(error),
    })
    return { checkpointId: input.checkpointId, ref: { kind: 'unsupported' }, supported: false }
  }
}

export async function restoreWorkspaceCheckpoint(
  sessionId: string,
  ref: WorkspaceCheckpointRef
): Promise<boolean> {
  if (ref.kind !== 'git') {
    return false
  }
  const result = Result.unwrap(
    await rendererIpc.workspace.restoreWorkspaceCheckpoint({ sessionId, ref })
  )
  return result.restored
}

export async function deleteWorkspaceCheckpoints(
  sessionId: string,
  entries: Array<{ checkpointId: string; ref: WorkspaceCheckpointRef }>
): Promise<void> {
  for (const entry of entries) {
    if (entry.ref.kind !== 'git') {
      continue
    }
    try {
      Result.unwrap(
        await rendererIpc.workspace.deleteWorkspaceCheckpoint({
          sessionId,
          checkpointId: entry.checkpointId,
          ref: entry.ref,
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
