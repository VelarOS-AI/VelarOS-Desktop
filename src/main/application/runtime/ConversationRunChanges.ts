import { isEmpty, Log, truncate } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { TimerScope } from '@velaros-ai/velaros/core/utils/TimerScope'

import {
  ConversationRunChangesLimits,
  type ConversationRunChangesProjection,
} from '../../../shared/conversation/ConversationRunChanges'
import type {
  ProjectRunCheckpoint,
  ProjectRunCheckpointsApi,
} from '../../infrastructure/storage/ProjectRunCheckpoints'

/** 一次运行的本轮改动账。 */
export interface ConversationRunChangesTrack {
  /**
   * 开跑前等检查点拍好；等不到（太慢、拍不成）这一轮就没有改动卡，照常开跑。运行被停下时立即返回。
   */
  ready(signal: AbortSignal): Promise<void>
  /**
   * 收尾：`collect` 时比出这一轮的改动交回 notice 载荷；没有用上的检查点、没有运行消息或没有改动时为 null。
   * 无论比不比都放掉检查点。
   */
  finish(
    runId: Nullable<string>,
    collect: boolean
  ): Promise<Nullable<ConversationRunChangesProjection>>
}

export interface ConversationRunChangesApi {
  /** 项目会话开跑前开始拍检查点：`root` 是项目根的真实路径，`rootPath` 是会话登记的写法（卡片按它读文件）。 */
  begin(sessionId: string, root: string, rootPath: string): ConversationRunChangesTrack
}

interface ConversationRunChangesTiming {
  /** 开跑前最多等检查点这么久。 */
  captureWaitMs: number
  /** 收尾比对最多这么久。 */
  collectTimeoutMs: number
}

/**
 * 大仓库头一次拍要把每个文件都算一遍哈希：再慢这一轮就不等了，检查点在后台拍完即弃，下一轮影子 index 已经热了。
 * 收尾比对超时按读不出来算，不让「完成」一直等着。
 */
const DefaultTiming: ConversationRunChangesTiming = {
  captureWaitMs: 10_000,
  collectTimeoutMs: 30_000,
}

const log = Log.tag('ConversationRunChanges')

/**
 * 本轮改动：项目会话的一次运行开跑前拍下工作区检查点，收尾时比出这一轮改了哪些文件，交给运行作为改动卡的
 * notice 发出。只看不回推：检查点比完就放掉，没有撤回、还原或对话回溯。
 */
export function createConversationRunChanges(
  checkpoints: ProjectRunCheckpointsApi,
  timing: ConversationRunChangesTiming = DefaultTiming
): ConversationRunChangesApi {
  return {
    begin: (sessionId, root, rootPath) =>
      new RunChangesTrack(checkpoints, timing, sessionId, root, rootPath),
  }
}

class RunChangesTrack implements ConversationRunChangesTrack {
  private readonly captured: Promise<Nullable<ProjectRunCheckpoint>>
  /** ready 等到、这一轮用得上的检查点。 */
  private checkpoint: Nullable<ProjectRunCheckpoint> = null
  private finished = false

  public constructor(
    private readonly checkpoints: ProjectRunCheckpointsApi,
    private readonly timing: ConversationRunChangesTiming,
    private readonly sessionId: string,
    root: string,
    private readonly rootPath: string
  ) {
    this.captured = checkpoints.capture(sessionId, root).catch((error: unknown) => {
      log.warn('拍不下这一轮的工作区检查点，这一轮不出改动卡', {
        sessionId,
        error: AppError.getMessage(error),
      })
      return null
    })
  }

  public async ready(signal: AbortSignal): Promise<void> {
    const timers = new TimerScope({ name: 'ConversationRunChanges.ready' })
    try {
      const checkpoint = await timers.withTimeout(this.timing.captureWaitMs, () => this.captured, {
        signal,
      })
      // 等的时候运行已经收尾：检查点交给 finish 那边放掉。
      if (!this.finished) this.checkpoint = checkpoint
    } catch (error) {
      // 运行被停下不用说；等不到的检查点由 finish 在它拍完时放掉。
      if (!signal.aborted)
        log.warn('工作区检查点拍得太久，这一轮不等了，不出改动卡', {
          sessionId: this.sessionId,
          error: AppError.getMessage(error),
        })
    } finally {
      timers.dispose()
    }
  }

  public async finish(
    runId: Nullable<string>,
    collect: boolean
  ): Promise<Nullable<ConversationRunChangesProjection>> {
    const checkpoint = this.checkpoint
    this.checkpoint = null
    this.finished = true
    if (!checkpoint) {
      // 没等到或没用上的检查点：拍完就放掉，收尾不等它。
      void this.captured.then(async (late) => {
        if (late) await this.release(late)
      })
      return null
    }
    try {
      return collect && runId ? await this.collect(checkpoint, runId) : null
    } finally {
      await this.release(checkpoint)
    }
  }

  /** 放掉检查点；放不掉只记日志，不拦运行收尾（残留的 ref 下一轮拍检查点时会清掉）。 */
  private async release(checkpoint: ProjectRunCheckpoint): Promise<void> {
    try {
      await this.checkpoints.release(checkpoint)
    } catch (error) {
      log.warn('放不掉这一轮的工作区检查点', {
        sessionId: this.sessionId,
        error: AppError.getMessage(error),
      })
    }
  }

  private async collect(
    checkpoint: ProjectRunCheckpoint,
    runId: string
  ): Promise<Nullable<ConversationRunChangesProjection>> {
    const timers = new TimerScope({ name: 'ConversationRunChanges.collect' })
    const projection = { runId, root: this.rootPath, files: [], omittedFiles: 0, error: null }
    try {
      const diff = await timers.withTimeout(this.timing.collectTimeoutMs, (signal) =>
        this.checkpoints.diff(checkpoint, signal)
      )
      if (isEmpty(diff.files) && diff.omittedFiles === 0) return null
      return { ...projection, ...diff, capturedAt: Date.now() }
    } catch (error) {
      log.warn('比不出这一轮的改动，改动卡说读不出来', {
        sessionId: this.sessionId,
        error: AppError.getMessage(error),
      })
      return {
        ...projection,
        capturedAt: Date.now(),
        error: truncate(AppError.getMessage(error), ConversationRunChangesLimits.errorChars),
      }
    } finally {
      timers.dispose()
    }
  }
}
