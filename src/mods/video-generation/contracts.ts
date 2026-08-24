import type { VideoGenerationProviderId } from '@velaros/ipc'

export { VideoGenerationModId, VideoGenerationModVersion } from './identity'

export const VideoGenerationSettingKeys = Object.freeze({
  provider: 'provider',
  aspectRatio: 'aspectRatio',
  durationSeconds: 'durationSeconds',
  resolution: 'resolution',
  requestTimeoutMs: 'requestTimeoutMs',
})

export const VideoGenerationCredentialSettingKeys = Object.freeze({
  google: '$credential.apiKey.google',
  runway: '$credential.apiKey.runway',
} satisfies Record<VideoGenerationProviderId, string>)

export type VideoGenerationAspectRatio = '16:9' | '9:16'
export type VideoGenerationResolution = '720p' | '1080p'
export type VideoGenerationDurationSeconds = 4 | 5 | 6 | 8 | 10

export interface VideoGenerationRuntimeConfig {
  readonly provider: VideoGenerationProviderId
  readonly aspectRatio: VideoGenerationAspectRatio
  readonly durationSeconds: VideoGenerationDurationSeconds
  readonly resolution: VideoGenerationResolution
  readonly requestTimeoutMs: number
}
