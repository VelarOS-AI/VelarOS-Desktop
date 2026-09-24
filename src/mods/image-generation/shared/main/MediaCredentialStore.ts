import { AppError } from '@velaros-ai/core/error'

import { type SecureStorageApi } from '../../../../main/platform/infrastructure/storage/FileSecureStorage'

export interface MediaModSettingsPort {
  readModSettings(modId: string): Readonly<Record<string, unknown>>
  patchModSettings(
    modId: string,
    values: Readonly<Record<string, boolean | number | string>>
  ): void
}

export class MediaCredentialStore<TProvider extends string> {
  public constructor(
    private readonly configService: MediaModSettingsPort,
    private readonly secureStorage: SecureStorageApi,
    private readonly modId: string,
    private readonly providers: readonly TProvider[],
    private readonly settingKeys: Readonly<Record<TProvider, string>>,
    private readonly unavailableMessage: string
  ) {}

  public read(provider: TProvider): string {
    const value = this.configService.readModSettings(this.modId)[this.settingKeys[provider]]
    const encrypted = typeof value === 'string' ? value.trim() : ''
    if (!encrypted || !this.secureStorage.isEncryptionAvailable()) return ''
    try {
      return this.secureStorage.decryptString(Buffer.from(encrypted, 'base64')).trim()
    } catch {
      // arch-guard:silent-catch-ok 旧密文不可解时按未配置处理，绝不把密文发给厂商。
      return ''
    }
  }

  public status(): {
    readonly configuredProviders: readonly TProvider[]
    readonly encryptionAvailable: boolean
  } {
    const encryptionAvailable = this.secureStorage.isEncryptionAvailable()
    return {
      configuredProviders: encryptionAvailable
        ? this.providers.filter((provider) => this.read(provider).length > 0)
        : [],
      encryptionAvailable,
    }
  }

  public save(provider: TProvider, apiKey: string): void {
    if (!this.providers.includes(provider))
      throw new AppError('VALIDATION', `不支持的生成服务：${provider}`)
    if (!this.secureStorage.isEncryptionAvailable())
      throw new AppError('UNAVAILABLE', this.unavailableMessage)

    const trimmed = apiKey.trim()
    this.configService.patchModSettings(this.modId, {
      [this.settingKeys[provider]]: trimmed
        ? this.secureStorage.encryptString(trimmed).toString('base64')
        : '',
    })
  }
}
