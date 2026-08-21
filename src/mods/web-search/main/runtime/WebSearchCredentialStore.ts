import { AppError } from '@velaros-ai/core/error'

import type { SecureStorageAdapter } from '../../../../main/storage/core/SecureStorage'
import { WebSearchModId, WebSearchSettingKeys } from '../../contracts'

/** Web Search 对宿主配置的最小需求；不把 ConfigService 的完整返回模型泄漏进 Mod。 */
export interface WebSearchModSettingsPort {
  readModSettings(modId: string): Readonly<Record<string, unknown>>
  patchModSettings(modId: string, values: Readonly<Record<string, boolean | number | string>>): void
}

function readEncryptedValue(configService: WebSearchModSettingsPort): string {
  const value = configService.readModSettings(WebSearchModId)[WebSearchSettingKeys.encryptedApiKey]
  return typeof value === 'string' ? value.trim() : ''
}

/**
 * 联网搜索凭据仓。
 *
 * 密文仍住 `mods.velaros.web-search` 配置分片，保持配置单源；加解密只在主进程发生，renderer
 * 查询永远只能拿到 configured/encryptionAvailable 两个布尔值。
 */
export class WebSearchCredentialStore {
  public constructor(
    private readonly configService: WebSearchModSettingsPort,
    private readonly secureStorage: SecureStorageAdapter
  ) {}

  public read(): string {
    const encrypted = readEncryptedValue(this.configService)
    if (!encrypted || !this.secureStorage.isEncryptionAvailable()) return ''
    try {
      return this.secureStorage.decryptString(Buffer.from(encrypted, 'base64')).trim()
    } catch {
      // arch-guard:silent-catch-ok 无法解密的旧凭据按未配置处理，绝不把密文误当 key 发出。
      return ''
    }
  }

  public status(): { readonly configured: boolean; readonly encryptionAvailable: boolean } {
    const encryptionAvailable = this.secureStorage.isEncryptionAvailable()
    return { configured: encryptionAvailable && this.read().length > 0, encryptionAvailable }
  }

  public save(apiKey: string): void {
    if (!this.secureStorage.isEncryptionAvailable())
      throw new AppError('UNAVAILABLE', '当前系统安全存储不可用，无法保存联网搜索 API key。')

    const trimmed = apiKey.trim()
    const encrypted = trimmed ? this.secureStorage.encryptString(trimmed).toString('base64') : ''
    this.configService.patchModSettings(WebSearchModId, {
      [WebSearchSettingKeys.encryptedApiKey]: encrypted,
    })
  }
}
