import type { WebSearchSettings, WebSearchSettingsUpdate } from '@velaros/ipc'
import { z } from 'zod'

import type { WebSearchApiConnection } from '@velaros-ai/capabilities/web'
import type { FetchTransport } from '@velaros-ai/velaros/core/utils/fetchWithTimeout'
import { fetchWithTimeout } from '@velaros-ai/velaros/core/utils/fetchWithTimeout'

import { userFacingError } from '@shared/UserFacingError'

import type { StoredWebSearchSettings } from '../../domain/rules/WebSearchSettingsRules'
import type { WebSearchCredentialStore } from '../../infrastructure/storage/WebSearchCredentialStore'

const TavilyUsageUrl = 'https://api.tavily.com/usage'
const TavilyVerificationTimeoutMs = 10_000
const TavilyUsageSchema = z.object({ key: z.object({ usage: z.number() }) })

/** 验证后原子保存搜索设置，向界面返回的回执只包含配置状态。 */
export class WebSearchSettingsService {
  private latestWrite = Symbol()

  public constructor(
    private readonly credentials: Pick<WebSearchCredentialStore, 'read' | 'write'>,
    private readonly fetcher: FetchTransport,
    private readonly verifyCustom: (
      connection: Extract<WebSearchApiConnection, { provider: 'custom' }>
    ) => Promise<unknown>
  ) {}

  public getSettings(): WebSearchSettings {
    return searchSettingsReceipt(this.credentials.read())
  }

  public getApiConnection(): Nullable<WebSearchApiConnection> {
    const { provider, tavilyApiKey, custom } = this.credentials.read()
    if (provider === 'tavily') return { provider, apiKey: tavilyApiKey }
    if (provider === 'custom' && custom)
      return { provider, endpoint: custom.endpoint, apiKey: custom.apiKey }
    return null
  }

  public async update(update: WebSearchSettingsUpdate): Promise<WebSearchSettings> {
    const write = (this.latestWrite = Symbol())
    const settings = this.credentials.read()
    const { provider } = update
    if (update.action === 'remove') {
      if (provider === 'tavily') settings.tavilyApiKey = ''
      else settings.custom = null
      if (settings.provider === provider) settings.provider = 'browser'
    } else {
      if (update.action === 'save') await this.saveProvider(settings, update)
      if (
        (provider === 'tavily' && !settings.tavilyApiKey) ||
        (provider === 'custom' && !settings.custom)
      )
        throw missingKey()
      settings.provider = provider
    }
    // 其他窗口已更改搜索设置时，迟到的验证结果不能覆盖新配置。
    if (this.latestWrite !== write)
      throw userFacingError('CONFLICT', 'Search settings update superseded', {
        key: 'errors.webSearchSettings.settingsChanged',
      })

    this.credentials.write(settings)
    return searchSettingsReceipt(settings)
  }

  private async saveProvider(
    settings: StoredWebSearchSettings,
    update: Extract<WebSearchSettingsUpdate, { action: 'save' }>
  ): Promise<void> {
    if (update.provider === 'tavily') {
      if (!update.apiKey) throw missingKey()
      await this.verifyTavily(update.apiKey)
      settings.tavilyApiKey = update.apiKey
      return
    }
    const { endpoint, name } = update
    const existing = settings.custom
    const apiKey = update.apiKey || (existing?.endpoint === endpoint ? existing.apiKey : '')
    if (!apiKey) throw missingKey()
    if (existing?.endpoint !== endpoint || existing.apiKey !== apiKey) {
      await this.verifyCustom({ provider: 'custom', endpoint, apiKey }).catch(() => {
        throw userFacingError('NETWORK', 'Custom search verification failed', {
          key: 'errors.webSearchSettings.customVerificationFailed',
        })
      })
    }
    settings.custom = { endpoint, name, apiKey }
  }

  private async verifyTavily(apiKey: string): Promise<void> {
    const outcome = await fetchWithTimeout(
      TavilyUsageUrl,
      {
        headers: { Authorization: `Bearer ${apiKey}` },
        cache: 'no-store',
        credentials: 'omit',
        redirect: 'error',
      },
      async (response) => {
        if (response.ok)
          return TavilyUsageSchema.safeParse(await response.json()).success
            ? 'valid'
            : 'unavailable'
        await response.body?.cancel()
        return response.status === 401 ? 'invalid' : 'unavailable'
      },
      { timeoutMs: TavilyVerificationTimeoutMs, fetch: this.fetcher }
    ).catch(() => 'unavailable' as const)

    if (outcome === 'invalid')
      throw userFacingError('AUTH', 'Tavily rejected the API key', {
        key: 'errors.webSearchSettings.invalidTavilyKey',
      })
    if (outcome !== 'valid')
      throw userFacingError('NETWORK', 'Tavily API key verification failed', {
        key: 'errors.webSearchSettings.tavilyVerificationUnavailable',
      })
  }
}

function searchSettingsReceipt(settings: StoredWebSearchSettings): WebSearchSettings {
  const { provider, tavilyApiKey, custom } = settings
  return {
    provider,
    tavilyConfigured: Boolean(tavilyApiKey),
    custom: custom && { name: custom.name, endpoint: custom.endpoint },
  }
}

function missingKey() {
  return userFacingError('VALIDATION', 'Search API key is required', {
    key: 'errors.webSearchSettings.missingKey',
  })
}
