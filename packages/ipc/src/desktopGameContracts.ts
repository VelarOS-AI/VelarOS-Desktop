/**
 * 游戏舞台的三态，**不是两态**。
 *
 * `idle` = 本会话从未启动过；`running` = 正在跑；`stopped` = 跑过又停了。
 * 真机截图抓到的错就是把它当两态：从未启动过的会话上，徽标写「已停止」——用户看到的是
 * 「跑挂了」，实际是「还没开始」。`running` 布尔保留是因为附着判定只关心「此刻有没有页面」，
 * 与「跑过没有」是两件事。
 */
export type GameRuntimeStatus = 'idle' | 'running' | 'stopped'

export interface GameRuntimeState {
  sessionId: string
  status: GameRuntimeStatus
  running: boolean
  url: Nullable<string>
}

export interface GameRuntimeSessionRequest {
  sessionId: string
}

export interface GameRuntimePagePresentationRequest extends GameRuntimeSessionRequest {
  webContentsId: number
}

export interface GameRuntimeStateChangedEvent {
  state: GameRuntimeState
}
