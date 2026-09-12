import { isEmpty, Log } from '@velaros-ai/core'
import { Result } from '@velaros-ai/core/result'

import type {
  DesktopProjectCheckpointCaptureResult,
  DesktopProjectCheckpointPathRestoreResult,
  DesktopProjectRunChangesCaptureResult,
  ProjectCheckpointPathRestore,
  ProjectCheckpointSnapshot,
} from '@velaros/ipc'

import { rendererIpc } from '@/ipc'

/**
 * 线性回退的工作区快照副作用层（包 IPC，原地多根）。
 *
 * 捕获失败不应阻断对话——上层据此退化为「仅对话」（snapshot.roots 为空）。
 * 还原 / 删除按多根快照逐仓库原地操作；不建 worktree、不切活动根。
 */

const EmptySnapshot: ProjectCheckpointSnapshot = { roots: [] }

export async function captureProjectCheckpoint(input: {
  sessionId: string
  checkpointId: string
  label: string
  rootPath?: LooseOptional<string>
  /** 一轮开跑前的检查点：主进程同时为这一轮开改动归属账本。 */
  openRun?: boolean
}): Promise<DesktopProjectCheckpointCaptureResult> {
  try {
    return Result.unwrap(await rendererIpc.project.captureProjectCheckpoint(input))
  } catch (error) {
    Log.tag('chatCheckpointEffects').warn('capture workspace checkpoint failed', {
      sessionId: input.sessionId,
      checkpointId: input.checkpointId,
      error: String(error),
    })
    return { checkpointId: input.checkpointId, snapshot: EmptySnapshot, supported: false }
  }
}

/**
 * 还原工作区检查点，返回**实际结果**而不是抛错。
 *
 * 抛错的老写法把回溯劈成了分叉态：某个根还原失败时异常在裁剪对话之前抛出，于是文件改了一半、
 * 对话一条没删，而用户只看到一句「只还原了 X/Y 个根」。文件与对话不同步这件事必须被建模成
 * 一个可以如实写进回溯说明的值，不能是一个中断控制流的异常。
 */
export async function restoreProjectCheckpoint(
  sessionId: string,
  snapshot: ProjectCheckpointSnapshot
): Promise<{ restoredRootCount: number; failedRoots: string[] }> {
  if (isEmpty(snapshot.roots)) return { restoredRootCount: 0, failedRoots: [] }

  try {
    const result = Result.unwrap(
      await rendererIpc.project.restoreProjectCheckpoint({ sessionId, snapshot })
    )
    return {
      restoredRootCount: result.restoredRoots,
      failedRoots: (result.failedRoots ?? []).map((entry) => entry.root),
    }
  } catch (error) {
    Log.tag('chatCheckpointEffects').warn('restore workspace checkpoint failed', {
      sessionId,
      error: String(error),
    })
    return { restoredRootCount: 0, failedRoots: snapshot.roots.map((entry) => entry.root) }
  }
}

/**
 * 回溯时按路径撤回 Agent 的改动，同样返回实际结果而不抛错：通道失败时这些路径所在的根都算没撤回、
 * 状态未知。
 */
export async function restoreProjectCheckpointPaths(
  sessionId: string,
  paths: ProjectCheckpointPathRestore[]
): Promise<DesktopProjectCheckpointPathRestoreResult> {
  if (isEmpty(paths)) return { restoredPaths: [], changedSince: [], failedRoots: [] }

  try {
    return Result.unwrap(
      await rendererIpc.project.restoreProjectCheckpointPaths({ sessionId, paths })
    )
  } catch (error) {
    Log.tag('chatCheckpointEffects').warn('restore agent paths from checkpoints failed', {
      sessionId,
      error: String(error),
    })
    return {
      restoredPaths: [],
      changedSince: [],
      failedRoots: [...new Set(paths.map((item) => item.root))].map((root) => ({
        root,
        error: String(error),
      })),
    }
  }
}

/** 一轮收尾的「本轮改动」（只含这一轮 Agent 改过的文件）；失败抛出，由调用方记进卡片。 */
export async function captureProjectRunChanges(input: {
  sessionId: string
  checkpointId: string
  before: ProjectCheckpointSnapshot
}): Promise<DesktopProjectRunChangesCaptureResult> {
  return Result.unwrap(await rendererIpc.project.captureProjectRunChanges(input))
}

export async function deleteProjectCheckpoints(
  sessionId: string,
  entries: Array<{ checkpointId: string; snapshot: ProjectCheckpointSnapshot }>
): Promise<void> {
  for (const entry of entries) {
    if (isEmpty(entry.snapshot.roots)) {
      continue
    }
    try {
      Result.unwrap(
        await rendererIpc.project.deleteProjectCheckpoint({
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
