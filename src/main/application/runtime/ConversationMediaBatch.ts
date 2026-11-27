import { randomUUID } from 'node:crypto'

import type { MediaGenerationBlock } from '@velaros/ipc/protocol'

import { Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import type { MediaGenerationApi, MediaGenerationResult } from '@velaros-ai/velaros/model'

import type { ConversationMediaOutcome } from '../../domain/types/ConversationTypes'

import { ConversationModelQueue } from './ConversationModelQueue'

/** 共享供应商请求槽。同一批先交付占位，每份成品独立落盘并用同一身份替换。 */
export class ConversationMediaBatch {
  private readonly queue = new ConversationModelQueue(4)

  public async generate({
    generator,
    prompts,
    signal,
    assertCurrent,
    publish,
    save,
    prepared,
  }: {
    generator: MediaGenerationApi
    prompts: readonly string[]
    signal: AbortSignal
    assertCurrent(): void
    publish(block: MediaGenerationBlock): void
    save(id: string, result: MediaGenerationResult): Promise<string>
    prepared(): Promise<void>
  }): Promise<ConversationMediaOutcome[]> {
    assertCurrent()
    const entries = prompts.map((prompt) => ({ id: randomUUID(), prompt }))
    for (const { id } of entries)
      publish({ type: 'media-generation', id, kind: generator.kind, status: 'generating' })
    await prepared()
    return Promise.all(
      entries.map(async ({ id, prompt }): Promise<ConversationMediaOutcome> => {
        const base = { type: 'media-generation', id, kind: generator.kind } as const
        let release: (() => void) | undefined
        try {
          release = await this.queue.acquire(signal)
          assertCurrent()
          signal.throwIfAborted()
          const media = await generator.generate(prompt, signal)
          assertCurrent()
          signal.throwIfAborted()
          const src = await save(id, media)
          assertCurrent()
          publish({ ...base, status: 'ready', src })
          return { id, status: 'ready' }
        } catch (error) {
          const status = signal.aborted ? 'cancelled' : 'failed'
          Log.tag('ConversationMedia').debug('媒体生成未完成', {
            error: AppError.getMessage(error),
          })
          publish({ ...base, status })
          return { id, status }
        } finally {
          release?.()
        }
      })
    )
  }
}
