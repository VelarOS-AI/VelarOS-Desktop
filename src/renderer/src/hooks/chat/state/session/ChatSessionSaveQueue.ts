/** 合并同一会话的快照请求；在途写入之后只补写最新状态，不积压完整快照。 */
export class ChatSessionSaveQueue {
  private readonly pending = new Map<string, { dirty: boolean }>()

  constructor(
    private readonly writeLatest: (sessionId: string) => Promise<void>,
    private readonly reportError: (error: unknown, sessionId: string) => void
  ) {}

  public request(sessionId: string): void {
    const existing = this.pending.get(sessionId)
    if (existing) {
      existing.dirty = true
      return
    }
    const entry = { dirty: true }
    this.pending.set(sessionId, entry)
    // 保留原先的微任务边界，让当前投影先提交恢复游标，并合并同一步的重复请求。
    void Promise.resolve().then(async () => {
      try {
        while (entry.dirty) {
          entry.dirty = false
          try {
            await this.writeLatest(sessionId)
            // @arch-guard:suspend code-style/require-error-logging 理由：错误通过注入的 reportError 统一记录，失败不阻断后续保存请求。
          } catch (error) {
            this.reportError(error, sessionId)
          }
        }
      } finally {
        this.pending.delete(sessionId)
      }
    })
  }
}
