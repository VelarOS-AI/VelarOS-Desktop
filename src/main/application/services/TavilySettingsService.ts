import { z } from 'zod'

import type { FetchTransport } from '@velaros-ai/velaros/core/utils/fetchWithTimeout'
import { fetchWithTimeout } from '@velaros-ai/velaros/core/utils/fetchWithTimeout'

import { userFacingError } from '@shared/UserFacingError'

import type { TavilyCredentialStore } from '../../infrastructure/storage/TavilyCredentialStore'

const TavilyUsageUrl = 'https://api.tavily.com/usage'
const TavilyVerificationTimeoutMs = 10_000
const TavilyUsageSchema = z.object({ key: z.object({ usage: z.number() }) })

/** 通过用量接口核对 Tavily 密钥，再写入本地凭据。 */
export class TavilySettingsService {
  private latestWrite = Symbol()

  public constructor(
    private readonly credentials: Pick<TavilyCredentialStore, 'getApiKey' | 'setApiKey'>,
    private readonly fetcher: FetchTransport
  ) {}

  public isConfigured(): boolean {
    return Boolean(this.credentials.getApiKey())
  }

  public async setApiKey(apiKey: string): Promise<boolean> {
    const write = (this.latestWrite = Symbol())
    if (apiKey) await this.verifyApiKey(apiKey)
    // 其他窗口移除或更换密钥后，迟到的验证结果不能再写入。
    if (this.latestWrite !== write)
      throw userFacingError('CONFLICT', 'Tavily credential update superseded', {
        key: 'errors.tavily.settingsChanged',
      })

    this.credentials.setApiKey(apiKey)
    return Boolean(apiKey)
  }

  private async verifyApiKey(apiKey: string): Promise<void> {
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
        key: 'errors.tavily.invalidApiKey',
      })
    if (outcome !== 'valid')
      throw userFacingError('NETWORK', 'Tavily API key verification failed', {
        key: 'errors.tavily.verificationUnavailable',
      })
  }
}
