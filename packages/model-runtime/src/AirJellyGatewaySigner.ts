import { createHmac, randomUUID } from 'node:crypto'

import { platformCompatibility } from '@velaros/core/utils/PlatformCompatibilityHelper'

type FetchInput = Parameters<typeof fetch>[0]
type FetchInit = Parameters<typeof fetch>[1]

/** AirJelly Gateway 运行时配置。 */
export interface AirJellyGatewayRuntimeConfig {
  gatewayUrl: string
  supabaseUrl: string
  supabaseAnonKey: string
  loginPort: number
  sessionCachePath: string
  airJellyAuthStoragePath: string
  clientVersion: string
}

// 内嵌签名密钥被拆成两段并用 mask 混淆，运行时再 XOR 还原。
const EmbeddedGatewaySigningParts = {
  partA: 'AibHvxIkZd9nk862Kf4IeQ==',
  maskA: '8f+i4z7pYwndR8RL8DCWDw==',
  partB: 'T1ckQcccxJ9hx4r5Q4tIOw==',
  maskB: 'ToNZbMr5SwilRx+PK0MSIQ==',
}

/**
 * AirJelly Gateway 请求签名器。
 *
 * 为每个请求清理旧鉴权头，写入 Bearer token、User-Agent 和 HMAC 签名头。
 */
class AirJellyGatewaySigner {
  private secret: Nullable<Buffer> = null

  /** 构造带签名的 fetch init。 */
  public buildSignedInit(
    config: AirJellyGatewayRuntimeConfig,
    input: FetchInput,
    init: FetchInit | undefined,
    token: string
  ): FetchInit {
    const url = this.getRequestUrl(input)
    const method = init?.method ?? (input instanceof Request ? input.method : 'GET')
    const headers = new Headers(
      init?.headers ?? optionalWhenLazy(input instanceof Request, () => (input as Request).headers)
    )

    // 调用方传入的旧鉴权/签名头不能复用，否则会造成签名不一致。
    Array.from(headers.keys()).forEach((key) => {
      const lower = key.toLowerCase()
      if (lower === 'authorization' || lower === 'user-agent' || lower.startsWith('x-airjelly-')) {
        headers.delete(key)
      }
    })

    headers.set('Authorization', `Bearer ${token}`)
    headers.set(
      'User-Agent',
      `AirJelly/${config.clientVersion} (${platformCompatibility.getPlatform()})`
    )

    Object.entries(this.buildSignatureHeaders(method, url)).forEach(([key, value]) => {
      headers.set(key, value)
    })

    return { ...init, headers }
  }

  /** 根据 timestamp、nonce、method 和 pathname 构造 HMAC 签名头。 */
  private buildSignatureHeaders(method: string, url: string): Record<string, string> {
    const timestamp = Math.floor(Date.now() / 1000).toString()
    const nonce = randomUUID()
    const pathname = new URL(url).pathname
    const payload = `${timestamp}${nonce}${method.toUpperCase()}${pathname}`
    const signature = createHmac('sha256', this.getSecret()).update(payload).digest('hex')

    return {
      'X-AirJelly-Timestamp': timestamp,
      'X-AirJelly-Nonce': nonce,
      'X-AirJelly-Signature': signature,
    }
  }

  /** 运行时还原并缓存签名密钥。 */
  private getSecret(): Buffer {
    if (this.secret) {
      return this.secret
    }

    const partA = this.xorBuffers(
      Buffer.from(EmbeddedGatewaySigningParts.partA, 'base64'),
      Buffer.from(EmbeddedGatewaySigningParts.maskA, 'base64')
    )
    const partB = this.xorBuffers(
      Buffer.from(EmbeddedGatewaySigningParts.partB, 'base64'),
      Buffer.from(EmbeddedGatewaySigningParts.maskB, 'base64')
    )
    this.secret = Buffer.concat([partA, partB])
    return this.secret
  }

  /** 对等长 buffer 做 XOR。 */
  private xorBuffers(a: Buffer, b: Buffer): Buffer {
    const result = Buffer.alloc(a.length)
    for (let index = 0; index < a.length; index += 1) {
      result[index] = a[index] ^ b[index]
    }
    return result
  }

  /** 从 fetch input 中提取 URL 字符串。 */
  private getRequestUrl(input: FetchInput): string {
    if (isString(input)) {
      return input
    }

    if (input instanceof URL) {
      return input.href
    }

    return input.url
  }
}

export { AirJellyGatewaySigner }
export type { FetchInit,FetchInput }
