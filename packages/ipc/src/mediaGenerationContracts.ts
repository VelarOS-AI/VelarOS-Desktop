export const ImageGenerationProviderIds = ['openai', 'google', 'runway', 'stability'] as const
export type ImageGenerationProviderId = (typeof ImageGenerationProviderIds)[number]

export const VideoGenerationProviderIds = ['google', 'runway'] as const
export type VideoGenerationProviderId = (typeof VideoGenerationProviderIds)[number]

export const MediaGenerationKinds = ['image', 'video'] as const
export type MediaGenerationKind = (typeof MediaGenerationKinds)[number]
export type MediaGenerationProviderId = ImageGenerationProviderId | VideoGenerationProviderId

export interface MediaGenerationCredentialStatus {
  readonly kind: MediaGenerationKind
  readonly configuredProviders: readonly MediaGenerationProviderId[]
  readonly encryptionAvailable: boolean
}

export interface MediaGenerationCredentialStatusRequest {
  readonly kind: MediaGenerationKind
}

export interface MediaGenerationSetApiKeyRequest {
  readonly kind: MediaGenerationKind
  readonly provider: MediaGenerationProviderId
  readonly apiKey: string
}
