import { readFile, rm } from 'node:fs/promises'

import {
  isNonBlankString,
  isNumber,
  isObject,
  isPlainObject,
  isString,
  isUndefined,
  toNullable,
} from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { writeFileAtomically } from '@velaros-ai/core/utils/FilePersistence'

import type { ExternalAgentBridgeAppEdition, ExternalAgentBridgeBinding } from '@velaros/ipc'
import {
  normalizeWebConversationProviderCapabilities,
  normalizeWebConversationProviderSnapshot,
} from '@velaros/ipc'

import { storagePathService } from '../../../../main/platform/bootstrap/assembly/SharedResources'
import { appLocalSecureStorage } from '../../../../main/platform/bootstrap/assembly/SharedResources'
import { type SecureStorageApi } from '../../../../main/platform/infrastructure/storage/FileSecureStorage'

export interface ExternalAgentBridgeCredential {
  schemaVersion: 1
  token: string
  binding: ExternalAgentBridgeBinding
}

export interface ChatGptPluginCredentialStoreLike {
  load(): Promise<Nullable<ExternalAgentBridgeCredential>>
  save(credential: ExternalAgentBridgeCredential): Promise<void>
  clear(): Promise<void>
}

interface ChatGptPluginCredentialStoreOptions {
  secureStorage?: SecureStorageApi
  statePath?: string
}

const AppEditions = new Set<ExternalAgentBridgeAppEdition>([
  'development',
  'stable',
  'preview',
  'test',
])

/** 浏览器桥设备令牌始终由主进程持有，并以应用私有凭据主密钥加密落盘。 */
export class ChatGptPluginCredentialStore implements ChatGptPluginCredentialStoreLike {
  readonly #path: string
  readonly #secureStorage: SecureStorageApi
  #cached: LooseOptional<ExternalAgentBridgeCredential>
  #mutationTail: Promise<void> = Promise.resolve()

  constructor(options: ChatGptPluginCredentialStoreOptions = {}) {
    this.#path = options.statePath ?? storagePathService.getExternalAgentBridgeCredentialPath()
    this.#secureStorage = options.secureStorage ?? appLocalSecureStorage
  }

  public async load(): Promise<Nullable<ExternalAgentBridgeCredential>> {
    if (!isUndefined(this.#cached)) return this.#cached
    try {
      const encrypted = await readFile(this.#path)
      const parsed: unknown = JSON.parse(this.#decrypt(encrypted))
      this.#cached = this.#readCredential(parsed)
      return this.#cached
    } catch (error) {
      if (isObject(error) && (error as { code?: unknown }).code === 'ENOENT') {
        this.#cached = null
        return null
      }
      if (error instanceof AppError) throw error
      throw new AppError('SECURITY', 'VelarOS 无法读取网页 Agent 桥设备凭据。', error)
    }
  }

  public async save(credential: ExternalAgentBridgeCredential): Promise<void> {
    const operation = this.#mutationTail.then(async () => {
      await writeFileAtomically(this.#path, this.#encrypt(JSON.stringify(credential)), {
        mode: 0o600,
      })
      this.#cached = credential
    })
    this.#mutationTail = operation.catch(
      () =>
        undefined /* arch-guard:silent-catch-ok 串行写队列链：真实 rejection 经 await operation 上报调用方，此处吞掉仅为不毒化队列 */
    )
    await operation
  }

  public async clear(): Promise<void> {
    const operation = this.#mutationTail.then(async () => {
      await rm(this.#path, { force: true })
      this.#cached = null
    })
    this.#mutationTail = operation.catch(
      () =>
        undefined /* arch-guard:silent-catch-ok 串行写队列链：真实 rejection 经 await operation 上报调用方，此处吞掉仅为不毒化队列 */
    )
    await operation
  }

  #readCredential(value: unknown): ExternalAgentBridgeCredential {
    if (!isPlainObject(value)) {
      throw new AppError('SECURITY', '网页 Agent 桥设备凭据格式无效。')
    }
    const binding = value.binding
    if (value.schemaVersion !== 1 || !isNonBlankString(value.token) || !isPlainObject(binding)) {
      throw new AppError('SECURITY', '网页 Agent 桥设备凭据版本无效。')
    }
    if (
      !isNonBlankString(binding.id) ||
      !isNonBlankString(binding.provider) ||
      !/^[a-z0-9][a-z0-9._-]{0,63}$/u.test(binding.provider.trim()) ||
      !isNonBlankString(binding.tabUrl) ||
      !isNumber(binding.connectedAt) ||
      !isNumber(binding.lastSeenAt)
    ) {
      throw new AppError('SECURITY', '网页 Agent 桥设备身份无效。')
    }
    let tabUrl: URL
    try {
      tabUrl = new URL(binding.tabUrl.trim())
    } catch {
      throw new AppError('SECURITY', '网页 Agent 桥设备页面地址无效。')
    }
    if (tabUrl.protocol !== 'https:') {
      throw new AppError('SECURITY', '网页 Agent 桥设备页面必须使用 HTTPS。')
    }
    return {
      schemaVersion: 1,
      token: value.token.trim(),
      binding: {
        id: binding.id.trim(),
        provider: binding.provider.trim(),
        appVersion: isString(binding.appVersion) ? toNullable(binding.appVersion.trim()) : null,
        appEdition:
          isString(binding.appEdition) &&
          AppEditions.has(binding.appEdition as ExternalAgentBridgeAppEdition)
            ? (binding.appEdition as ExternalAgentBridgeAppEdition)
            : null,
        capabilities: normalizeWebConversationProviderCapabilities(binding.capabilities),
        tabUrl: tabUrl.toString(),
        modelLabel: isString(binding.modelLabel) ? toNullable(binding.modelLabel.trim()) : null,
        providerSnapshot: normalizeWebConversationProviderSnapshot(
          binding.providerSnapshot,
          binding.provider.trim()
        ),
        connectedAt: binding.connectedAt,
        lastSeenAt: binding.lastSeenAt,
      },
    }
  }

  #decrypt(encrypted: Buffer): string {
    this.#assertEncryptionAvailable()
    try {
      return this.#secureStorage.decryptString(encrypted)
    } catch (error) {
      throw new AppError('STORAGE', '无法读取网页 Agent 桥凭据。', error)
    }
  }

  #encrypt(value: string): Buffer {
    this.#assertEncryptionAvailable()
    try {
      return this.#secureStorage.encryptString(value)
    } catch (error) {
      throw new AppError('STORAGE', '无法保存网页 Agent 桥凭据。', error)
    }
  }

  #assertEncryptionAvailable(): void {
    if (!this.#secureStorage.isEncryptionAvailable()) {
      throw new AppError('STORAGE', '当前本地凭据存储不可用。')
    }
  }
}
