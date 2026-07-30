export interface GameRuntimeState {
  sessionId: string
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
