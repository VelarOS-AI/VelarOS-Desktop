import type { ChatConfig } from '@velaros/ipc'

import { Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'

import { serializeChatConfig } from './chatConfig.shared'

type ChatConfigSnapshot =
  | { status: 'loading' | 'saving'; config: Nullable<ChatConfig> }
  | { status: 'ready' | 'saved'; config: ChatConfig }
  | { status: 'error'; config: Nullable<ChatConfig>; error: AppError }

interface ChatConfigStateOptions {
  load(): Promise<ChatConfig>
  save(config: ChatConfig): Promise<void>
}

/** 已提交的聊天选择与读写回执；写序固定，过期读取不能覆盖用户的新选择。 */
export class ChatConfigState {
  private snapshot: ChatConfigSnapshot = { status: 'loading', config: null }
  private readonly listeners = new Set<() => void>()
  private writes: Promise<void> = Promise.resolve()
  private generation = 0

  public constructor(private readonly options: ChatConfigStateOptions) {}

  public readonly getSnapshot = (): ChatConfigSnapshot => this.snapshot

  public readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  public async refresh(): Promise<void> {
    const generation = ++this.generation
    this.publish({ status: 'loading', config: null })
    try {
      await this.writes
      if (generation !== this.generation) return
      const config = await this.options.load()
      if (generation === this.generation) this.publish({ status: 'ready', config })
    } catch (error) {
      if (generation === this.generation)
        this.publish({ status: 'error', config: null, error: AppError.from(error, 'IPC') })
    }
  }

  public replace(config: ChatConfig): Promise<void> {
    if (
      (this.snapshot.status === 'ready' || this.snapshot.status === 'saved') &&
      serializeChatConfig(this.snapshot.config) === serializeChatConfig(config)
    )
      return Promise.resolve()

    const next = { ...config }
    const generation = ++this.generation
    const operation = this.writes.then(async () => {
      try {
        await this.options.save(next)
        // 较早写入也是盘面真值：后继写失败时应保留它，不能退回更早的选择。
        this.publish(
          generation === this.generation
            ? { status: 'saved', config: next }
            : { ...this.snapshot, config: next }
        )
      } catch (error) {
        const failure = AppError.from(error, 'IPC')
        if (generation === this.generation)
          this.publish({ status: 'error', config: this.snapshot.config, error: failure })
        else Log.tag('chat-config').warn('Superseded chat configuration write failed', failure)
      }
    })
    this.writes = operation
    this.publish({ status: 'saving', config: this.snapshot.config })
    return operation
  }

  private publish(snapshot: ChatConfigSnapshot): void {
    this.snapshot = snapshot
    for (const listener of this.listeners) {
      try {
        listener()
      } catch (error) {
        Log.tag('chat-config').warn('Chat configuration listener failed', error)
      }
    }
  }
}
