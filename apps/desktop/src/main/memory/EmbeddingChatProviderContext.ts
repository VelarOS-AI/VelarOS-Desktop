import { AsyncLocalStorage } from 'node:async_hooks'

import { isTrue,toNullable } from '@velaros-ai/core'
import type { ChatProviderId } from '@velaros-ai/model-runtime'

interface EmbeddingChatProviderContextState {
  provider?: ChatProviderId
  manualEmbeddingAllowed?: boolean
  answerEmbeddingAllowed?: boolean
}

class EmbeddingChatProviderContext {
  private readonly storage = new AsyncLocalStorage<EmbeddingChatProviderContextState>()

  public runWithProvider<T>(provider: ChatProviderId, callback: () => T): T {
    return this.runWith({ provider }, callback)
  }

  public runWithAnswerProvider<T>(provider: ChatProviderId, callback: () => T): T {
    return this.runWith({ provider, answerEmbeddingAllowed: true }, callback)
  }

  public runWithManualEmbedding<T>(callback: () => T): T {
    return this.runWith({ manualEmbeddingAllowed: true }, callback)
  }

  public runWithAnswerEmbedding<T>(callback: () => T): T {
    return this.runWith({ answerEmbeddingAllowed: true }, callback)
  }

  public getProvider(): Nullable<ChatProviderId> {
    return toNullable(this.storage.getStore()?.provider)
  }

  public isManualEmbeddingAllowed(): boolean {
    return isTrue(this.storage.getStore()?.manualEmbeddingAllowed)
  }

  public isAnswerEmbeddingAllowed(): boolean {
    return isTrue(this.storage.getStore()?.answerEmbeddingAllowed)
  }

  private runWith<T>(patch: EmbeddingChatProviderContextState, callback: () => T): T {
    return this.storage.run({ ...(this.storage.getStore() ?? {}), ...patch }, callback)
  }
}

const embeddingChatProviderContext = new EmbeddingChatProviderContext()

export { EmbeddingChatProviderContext, embeddingChatProviderContext }
