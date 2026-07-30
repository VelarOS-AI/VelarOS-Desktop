import {
  type GameRuntimePagePresentationRequest,
  type GameRuntimeSessionRequest,
  type GameRuntimeState,
  IpcChannel,
} from '@velaros/ipc'

import type { ToolContextBuilder } from '../agent/context/ToolContext'
import { BaseIpcAdapter } from '../ipc/Base'
import { typedIpc } from '../ipc/TypedIpc'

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
  }
}

export { GameIpc }
