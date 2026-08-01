import { toOptional } from '@velaros-ai/core'

import {
  type GameRuntimePagePresentationRequest,
  type GameRuntimeSessionRequest,
  type GameRuntimeState,
  type GameStageDebugSnapshot,
  type GameStageOverlayRequest,
  type GameStageRunRequest,
  type GameStageScreenshotResult,
  type GameStageSnapshot,
  type GameStageStopRequest,
  IpcChannel,
} from '@velaros/ipc'

import type { ToolContextBuilder } from '../agent/context/ToolContext'
import { BaseIpcAdapter } from '../ipc/Base'
import { typedIpc } from '../ipc/TypedIpc'

/**
 * 游戏舞台的 IPC 面。
 *
 * 分两族：**展示**（附着/脱离 webview、状态广播）与**驱动**（起停、换幕、截图、调试读数）。
 * 驱动族是「人不必求 AI 就能自己开关」的落点——它们与 `game_*` 工具走同一个能力对象，
 * 不另起一份运行态（蓝图 §6.2「同一个运行态，不要壳和工具各起一份」）。
 *
 * 起停后统一回**整份舞台快照**而不是运行态一格：换幕/重启会连带改变工程摘要读数与体检结论，
 * 分两次取会让界面出现一帧自相矛盾的中间态。
 */
class GameIpc extends BaseIpcAdapter {
  public constructor(private readonly context: ToolContextBuilder) {
    super()
  }

  protected registerHandlers(): void {
    this.context.subscribeGameStage((state) => {
      typedIpc.renderer.broadcast(IpcChannel.Game_RuntimeStateChanged, { state })
    })

    this.handleResult(
      IpcChannel.Game_GetRuntimeState,
      (_event, request: GameRuntimeSessionRequest): GameRuntimeState =>
        this.context.getGameStageSnapshot(request.sessionId)
    )
    this.handleResult(
      IpcChannel.Game_AttachRuntimePage,
      async (_event, request: GameRuntimePagePresentationRequest): Promise<GameRuntimeState> => {
        await this.context.attachGameStage(request.sessionId, request.webContentsId)
        return this.context.getGameStageSnapshot(request.sessionId)
      }
    )
    this.handleResult(
      IpcChannel.Game_DetachRuntimePage,
      async (_event, request: GameRuntimeSessionRequest): Promise<GameRuntimeState> => {
        await this.context.detachGameStage(request.sessionId)
        return this.context.getGameStageSnapshot(request.sessionId)
      }
    )
    this.handleResult(
      IpcChannel.Game_GetStageSnapshot,
      (_event, request: GameRuntimeSessionRequest): Promise<GameStageSnapshot> =>
        this.context.readGameStageSnapshot(request.sessionId)
    )
    this.handleResult(
      IpcChannel.Game_RunRuntime,
      async (_event, request: GameStageRunRequest): Promise<GameStageSnapshot> => {
        await this.context.runGameFromStage(request.sessionId, {
          sceneId: toOptional(request.sceneId),
          restart: toOptional(request.restart),
        })
        return this.context.readGameStageSnapshot(request.sessionId)
      }
    )
    this.handleResult(
      IpcChannel.Game_StopRuntime,
      async (_event, request: GameStageStopRequest): Promise<GameStageSnapshot> => {
        await this.context.stopGameFromStage(request.sessionId, !!request.force)
        return this.context.readGameStageSnapshot(request.sessionId)
      }
    )
    this.handleResult(
      IpcChannel.Game_CaptureScreenshot,
      (_event, request: GameRuntimeSessionRequest): Promise<GameStageScreenshotResult> =>
        this.context.captureGameStageScreenshot(request.sessionId)
    )
    this.handleResult(
      IpcChannel.Game_ReadDebugSnapshot,
      (_event, request: GameRuntimeSessionRequest): Promise<GameStageDebugSnapshot> =>
        this.context.readGameStageDebugSnapshot(request.sessionId)
    )
    this.handleResult(
      IpcChannel.Game_SetOverlayVisible,
      (_event, request: GameStageOverlayRequest): Promise<void> =>
        this.context.setGameStageOverlayVisible(request.sessionId, request.visible)
    )
  }
}

export { GameIpc }
