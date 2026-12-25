import { SharedAccountStore } from '@velaros-ai/host-runtime/SharedAccountStore'
import type { CloudOfflineRuntimeCache } from '../../domain/types/AccountTypes'
import type { SecureStorageApi } from '../../infrastructure/storage/FileSecureStorage'
import type { CloudAccountLocalStoreApi } from './CloudAccountLocalStore'

/** 共享账号池的位置、产品身份与加密由组合根指定。 */
interface SharedCloudAccountStoreOptions {
  readonly productId: string
  readonly rootDir: string
  readonly secureStorage?: SecureStorageApi
}

export class SharedCloudAccountStore extends SharedAccountStore {
  public constructor(
    private readonly local: CloudAccountLocalStoreApi,
    options: SharedCloudAccountStoreOptions
  ) {
    super({ ...options, createDeviceId: () => local.getDeviceId() })
  }
  public loadOfflineRuntime(): Promise<Nullable<CloudOfflineRuntimeCache>> {
    return this.local.loadOfflineRuntime()
  }

  public saveOfflineRuntime(runtime: CloudOfflineRuntimeCache): Promise<void> {
    return this.local.saveOfflineRuntime(runtime)
  }

  public consumeOfflineActiveSeconds(seconds: number): Promise<void> {
    return this.local.consumeOfflineActiveSeconds(seconds)
  }

  public getAnalyticsId(): Promise<string> {
    return this.local.getAnalyticsId?.() ?? Promise.resolve(crypto.randomUUID())
  }

  public loadProductAnalyticsLastAttemptAt(): Promise<Nullable<number>> {
    return this.local.loadProductAnalyticsLastAttemptAt()
  }

  public saveProductAnalyticsLastAttemptAt(timestamp: number): Promise<void> {
    return this.local.saveProductAnalyticsLastAttemptAt(timestamp)
  }
}
