import { AsyncLocalStorage } from 'node:async_hooks'

import type { ChatProviderId } from '@shared/types'

interface EmbeddingChatProviderContextState {
  provider: ChatProviderId
}

class EmbeddingChatProviderContext {
  private readonly storage = new AsyncLocalStorage<EmbeddingChatProviderContextState>()

  public runWithProvider<T>(provider: ChatProviderId, callback: () => T): T {
    return this.storage.run({ provider }, callback)
  }

  public getProvider(): Nullable<ChatProviderId> {
    return toNullable(this.storage.getStore()?.provider)
  }
}

const embeddingChatProviderContext = new EmbeddingChatProviderContext()

export { EmbeddingChatProviderContext, embeddingChatProviderContext }
