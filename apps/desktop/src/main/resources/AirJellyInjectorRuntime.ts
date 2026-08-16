import { createDecipheriv, createHash } from 'node:crypto'

import { AppError } from '@velaros-ai/core/error'
import type { ChatProviderId } from '@velaros-ai/model'
import type { ProviderScriptRegistry } from '@velaros-ai/model/node'

import type { CloudLocalPluginUnlock } from '@velaros/ipc'

import type { ConfigService } from '../config/Service'
import {
  type AirJellyInjectorArtifactReader,
  airJellyInjectorArtifactStore,
  type AirJellyInjectorRuntimeSpec,
} from '../storage/resources/AirJellyInjectorArtifactStore'

interface LocalAirJellyPluginUnlockClient {
  unlockLocalAirJellyPlugin(
    pluginId: 'airjelly-injector',
    keyId: string
  ): Promise<CloudLocalPluginUnlock>
}

interface AirJellyInjectorRuntimeOptions {
  cloud: LocalAirJellyPluginUnlockClient
  config: Pick<ConfigService, 'refreshProviderScriptAvailability'>
  registry: ProviderScriptRegistry
  artifactStore?: AirJellyInjectorArtifactReader
  onChanged?: () => void
}

const AirJellyProviderId = 'airjelly' as ChatProviderId

/** AirJelly 在设置页和聊天框共用的系统默认模型档位。 */
export const AirJellyDefaultChatModel = 'ultra'

/**
 * 本地 AirJelly Injector 的 fail-closed 运行时：插件只由 AirJelly 在本机安装，磁盘只保存
 * AES-GCM 密文；Cloud 实时确认官方身份并返回解锁 key 后，源码才在主进程内存中短暂解密执行。
 */
export class AirJellyInjectorRuntime {
  readonly #cloud: LocalAirJellyPluginUnlockClient
  readonly #config: Pick<ConfigService, 'refreshProviderScriptAvailability'>
  readonly #registry: ProviderScriptRegistry
  readonly #artifactStore: AirJellyInjectorArtifactReader
  readonly #onChanged: () => void
  #officialAccess = false
  #activeFingerprint: Nullable<string> = null
  #activeScriptPath: Nullable<string> = null
  #transition: Promise<void> = Promise.resolve()

  public constructor(options: AirJellyInjectorRuntimeOptions) {
    this.#cloud = options.cloud
    this.#config = options.config
    this.#registry = options.registry
    this.#artifactStore = options.artifactStore ?? airJellyInjectorArtifactStore
    this.#onChanged = options.onChanged ?? (() => undefined)
  }

  public setOfficialAccess(allowed: boolean): Promise<void> {
    this.#officialAccess = allowed
    return this.synchronize()
  }

  public synchronize(): Promise<void> {
    const operation = this.#transition.then(() => this.#synchronizeNow())
    this.#transition = operation.catch(
      () =>
        undefined /* arch-guard:silent-catch-ok 真实 rejection 经 operation 返回给调用方，#transition 仅吞掉以免毒化下次同步 */
    )
    return operation
  }

  async #synchronizeNow(): Promise<void> {
    const spec = this.#artifactStore.resolve()
    if (!this.#officialAccess || !spec) {
      this.#deactivate()
      return
    }

    const fingerprint = `${spec.version}:${spec.encryption.ciphertextSha256}:${spec.encryption.keyId}`
    const activeScript = this.#registry.getProviderScript(AirJellyProviderId)
    if (
      this.#activeFingerprint === fingerprint &&
      this.#activeScriptPath !== null &&
      activeScript?.scriptPath === this.#activeScriptPath
    ) return

    this.#deactivate()
    const unlock = await this.#cloud.unlockLocalAirJellyPlugin(
      'airjelly-injector',
      spec.encryption.keyId
    )
    const source = await this.#decrypt(spec, unlock)
    try {
      const providerId = this.#registry.registerSource({
        source,
        scriptPath: `${spec.encryptedEntryPath}.memory.js`,
        configPath: spec.manifestPath,
      })
      if (providerId !== AirJellyProviderId) {
        this.#registry.unregisterProvider(providerId)
        throw new AppError('SECURITY', 'AirJelly Injector 注册了意外的 provider。')
      }
      this.#activeScriptPath = this.#registry.getProviderScript(providerId)?.scriptPath ?? null
      this.#activeFingerprint = fingerprint
      this.#publishRegistryChange()
    } finally {
      // JS 字符串由 V8 管理，无法可靠原地擦除；这里只确保 key/cipher/plain Buffer 不持久化。
      // registerSource 返回后不再保留 source 引用，等待 GC 回收。
    }
  }

  async #decrypt(
    spec: AirJellyInjectorRuntimeSpec,
    unlock: CloudLocalPluginUnlock
  ): Promise<string> {
    if (unlock.algorithm !== 'aes-256-gcm' || unlock.keyId !== spec.encryption.keyId) {
      throw new AppError('SECURITY', 'AirJelly Injector 解锁响应与本地产物不匹配。')
    }

    const key = Buffer.from(unlock.keyBase64, 'base64')
    const iv = Buffer.from(spec.encryption.ivBase64, 'base64')
    const authTag = Buffer.from(spec.encryption.authTagBase64, 'base64')
    const ciphertext = await this.#artifactStore.readEncryptedEntry(spec)
    let plaintext: Nullable<Buffer> = null
    try {
      if (key.byteLength !== 32 || iv.byteLength !== 12 || authTag.byteLength !== 16) {
        throw new AppError('SECURITY', 'AirJelly Injector 加密参数无效。')
      }
      if (sha256(ciphertext) !== spec.encryption.ciphertextSha256) {
        throw new AppError('SECURITY', 'AirJelly Injector 本地密文校验失败。')
      }

      const decipher = createDecipheriv('aes-256-gcm', key, iv)
      decipher.setAAD(Buffer.from(spec.encryption.aad, 'utf8'))
      decipher.setAuthTag(authTag)
      plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()])
      if (sha256(plaintext) !== spec.encryption.plaintextSha256) {
        throw new AppError('SECURITY', 'AirJelly Injector 明文完整性校验失败。')
      }
      return plaintext.toString('utf8')
    } finally {
      key.fill(0)
      iv.fill(0)
      authTag.fill(0)
      ciphertext.fill(0)
      plaintext?.fill(0)
    }
  }

  #deactivate(): void {
    if (!this.#activeFingerprint || !this.#activeScriptPath) return

    const activeScript = this.#registry.getProviderScript(AirJellyProviderId)
    const removed = activeScript?.scriptPath === this.#activeScriptPath
      ? this.#registry.unregisterProvider(AirJellyProviderId)
      : false
    this.#activeFingerprint = null
    this.#activeScriptPath = null
    if (removed) this.#publishRegistryChange()
  }

  #publishRegistryChange(): void {
    this.#config.refreshProviderScriptAvailability()
    this.#onChanged()
  }
}

function sha256(value: Uint8Array): string {
  return createHash('sha256').update(value).digest('hex')
}
