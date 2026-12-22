/** 一个运行独占一个 Cua 连接，截图和控件令牌只在连接内有效。 */
export interface CuaResult {
  data: Record<string, unknown>
  images: { mediaType: string; data: string }[]
}
export interface CuaPort {
  call(name: string, input: Record<string, unknown>, signal: AbortSignal): Promise<CuaResult>
}
export interface CuaDriver extends CuaPort {
  close(): Promise<void>
}
export interface PointerFeedback {
  x: number
  y: number
  processId: number
  appName: string
  clip: Nullable<{ x: number; y: number; width: number; height: number }>
  motion:
    | { kind: 'move' | 'text' }
    | { kind: 'click'; count: number }
    | { kind: 'scroll'; direction: 'up' | 'down' | 'left' | 'right' }
    | { kind: 'drag'; to: { x: number; y: number }; duration: number }
}
