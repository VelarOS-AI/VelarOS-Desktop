import { TimerScope } from '@velaros-ai/core/utils/TimerScope'

/**
 * 环境回合上下文「可见写入」变更广播器：按会话防抖合并 append 通知，
 * 到点后经注入的 broadcast 端口通知 renderer 重新 peek（模型专用 source 不经此路）。
 * 取代旧 composition/chat.ts 里的内联防抖闭包三件套（TimerScope + pending Set + subscribe 回调）。
 */
class TurnContextChangedBroadcaster {
  private readonly timers = new TimerScope({ name: 'TurnContextChangedBroadcast' })
  private readonly pendingSessions = new Set<string>()

  constructor(
    private readonly broadcastSessionChanged: (sessionId: string) => void,
    private readonly debounceMs = 300
  ) {}

  /** 记一次会话可见写入；防抖窗口内的重复通知合并成一次广播。 */
  public notify(sessionId: string): void {
    if (this.pendingSessions.has(sessionId)) return
    this.pendingSessions.add(sessionId)
    this.timers.after(
      this.debounceMs,
      () => {
        this.pendingSessions.delete(sessionId)
        this.broadcastSessionChanged(sessionId)
      },
      { label: sessionId, unref: true }
    )
  }
}

export { TurnContextChangedBroadcaster }
