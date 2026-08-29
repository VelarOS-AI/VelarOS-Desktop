import type { ImageGenerationProviderId } from '@velaros/ipc'

export { ImageGenerationModId, ImageGenerationModVersion } from './identity'

export const ImageGenerationSettingKeys = Object.freeze({
  provider: 'provider',
  aspectRatio: 'aspectRatio',
  quality: 'quality',
})

/** 厂商排队、生成与下载共用的固定长超时。 */
export const ImageGenerationRequestTimeoutMs = 60 * 60 * 1_000

export const ImageGenerationCredentialSettingKeys = Object.freeze({
  openai: '$credential.apiKey.openai',
  google: '$credential.apiKey.google',
  runway: '$credential.apiKey.runway',
  stability: '$credential.apiKey.stability',
} satisfies Record<ImageGenerationProviderId, string>)

export type ImageGenerationAspectRatio = '1:1' | '3:2' | '2:3' | '16:9' | '9:16'
export type ImageGenerationQuality = 'standard' | 'high'

export const ImageGenerationAspectRatiosByProvider = Object.freeze({
  openai: ['1:1', '3:2', '2:3'],
  google: ['1:1', '3:2', '2:3', '16:9', '9:16'],
  runway: ['1:1', '16:9', '9:16'],
  stability: ['1:1', '3:2', '2:3', '16:9', '9:16'],
} satisfies Record<ImageGenerationProviderId, readonly ImageGenerationAspectRatio[]>)

export interface ImageGenerationRuntimeConfig {
  readonly provider: ImageGenerationProviderId
  readonly aspectRatio: ImageGenerationAspectRatio
  readonly quality: ImageGenerationQuality
  readonly requestTimeoutMs: number
}
