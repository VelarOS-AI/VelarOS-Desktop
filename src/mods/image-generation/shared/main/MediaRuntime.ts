import { AppError } from '@velaros-ai/core/error'

import {
  type ImageGenerationProviderId,
  ImageGenerationProviderIds,
  type MediaGenerationCredentialStatus,
  type MediaGenerationKind,
  type MediaGenerationProviderId,
  type VideoGenerationProviderId,
  VideoGenerationProviderIds,
} from '@velaros/ipc'

import { electronSecureStorage } from '../../../../main/storage/core/SecureStorage'
import {
  type VideoGenerationAspectRatio,
  VideoGenerationCredentialSettingKeys,
  VideoGenerationModId,
  type VideoGenerationResolution,
  type VideoGenerationRuntimeConfig,
  VideoGenerationSettingKeys,
} from '../../../video-generation/contracts'
import {
  type ImageGenerationAspectRatio,
  ImageGenerationAspectRatiosByProvider,
  ImageGenerationCredentialSettingKeys,
  ImageGenerationModId,
  type ImageGenerationQuality,
  type ImageGenerationRuntimeConfig,
  ImageGenerationSettingKeys,
} from '../../contracts'

import { MediaCredentialStore, type MediaModSettingsPort } from './MediaCredentialStore'

let configService: Nullable<MediaModSettingsPort> = null
let imageCredentials: Nullable<MediaCredentialStore<ImageGenerationProviderId>> = null
let videoCredentials: Nullable<MediaCredentialStore<VideoGenerationProviderId>> = null

function readString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function readBoundedInteger(value: unknown, fallback: number, min: number, max: number): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.min(max, Math.max(min, Math.round(value)))
    : fallback
}

export function bindMediaGenerationConfigService(service: MediaModSettingsPort): void {
  configService = service
  imageCredentials = new MediaCredentialStore(
    service,
    electronSecureStorage,
    ImageGenerationModId,
    ImageGenerationProviderIds,
    ImageGenerationCredentialSettingKeys,
    '当前系统安全存储不可用，无法保存图片生成 API key。'
  )
  videoCredentials = new MediaCredentialStore(
    service,
    electronSecureStorage,
    VideoGenerationModId,
    VideoGenerationProviderIds,
    VideoGenerationCredentialSettingKeys,
    '当前系统安全存储不可用，无法保存视频生成 API key。'
  )
}

const ImageProviderEnvironmentKeys = Object.freeze({
  openai: 'OPENAI_API_KEY',
  google: 'GEMINI_API_KEY',
  runway: 'RUNWAYML_API_SECRET',
  stability: 'STABILITY_API_KEY',
} satisfies Record<ImageGenerationProviderId, string>)

const VideoProviderEnvironmentKeys = Object.freeze({
  google: 'GEMINI_API_KEY',
  runway: 'RUNWAYML_API_SECRET',
} satisfies Record<VideoGenerationProviderId, string>)

export function readImageGenerationApiKey(provider: ImageGenerationProviderId): string {
  return (
    imageCredentials?.read(provider) || readString(process.env[ImageProviderEnvironmentKeys[provider]])
  )
}

export function readVideoGenerationApiKey(provider: VideoGenerationProviderId): string {
  return (
    videoCredentials?.read(provider) || readString(process.env[VideoProviderEnvironmentKeys[provider]])
  )
}

export function readImageGenerationRuntimeConfig(): ImageGenerationRuntimeConfig {
  const values = configService?.readModSettings(ImageGenerationModId) ?? {}
  const providerValue = readString(values[ImageGenerationSettingKeys.provider])
  const provider: ImageGenerationProviderId = ImageGenerationProviderIds.includes(
    providerValue as ImageGenerationProviderId
  )
    ? (providerValue as ImageGenerationProviderId)
    : 'openai'
  const ratioValue = readString(values[ImageGenerationSettingKeys.aspectRatio])
  const supportedRatios = ImageGenerationAspectRatiosByProvider[provider]
  const aspectRatio: ImageGenerationAspectRatio = (supportedRatios as readonly string[]).includes(
    ratioValue
  )
    ? (ratioValue as ImageGenerationAspectRatio)
    : '1:1'
  const qualityValue = readString(values[ImageGenerationSettingKeys.quality])
  const quality: ImageGenerationQuality = qualityValue === 'high' ? 'high' : 'standard'
  return Object.freeze({
    provider,
    aspectRatio,
    quality,
    requestTimeoutMs: readBoundedInteger(
      values[ImageGenerationSettingKeys.requestTimeoutMs],
      180_000,
      30_000,
      600_000
    ),
  })
}

export function readVideoGenerationRuntimeConfig(): VideoGenerationRuntimeConfig {
  const values = configService?.readModSettings(VideoGenerationModId) ?? {}
  const providerValue = readString(values[VideoGenerationSettingKeys.provider])
  const provider: VideoGenerationProviderId = VideoGenerationProviderIds.includes(
    providerValue as VideoGenerationProviderId
  )
    ? (providerValue as VideoGenerationProviderId)
    : 'google'
  const ratioValue = readString(values[VideoGenerationSettingKeys.aspectRatio])
  const aspectRatio: VideoGenerationAspectRatio = ratioValue === '9:16' ? '9:16' : '16:9'
  const resolutionValue = readString(values[VideoGenerationSettingKeys.resolution])
  const resolution: VideoGenerationResolution =
    resolutionValue === '1080p' ? '1080p' : '720p'
  const durationValue = readBoundedInteger(
    values[VideoGenerationSettingKeys.durationSeconds],
    8,
    4,
    10
  )
  const durationSeconds =
    provider === 'google'
      ? resolution === '1080p'
        ? 8
        : durationValue <= 4
          ? 4
          : durationValue <= 6
            ? 6
            : 8
      : durationValue >= 10
        ? 10
        : 5
  return Object.freeze({
    provider,
    aspectRatio,
    durationSeconds,
    resolution,
    requestTimeoutMs: readBoundedInteger(
      values[VideoGenerationSettingKeys.requestTimeoutMs],
      600_000,
      60_000,
      1_200_000
    ),
  })
}

export function getMediaGenerationCredentialStatus(
  kind: MediaGenerationKind
): MediaGenerationCredentialStatus {
  const status = kind === 'image' ? imageCredentials?.status() : videoCredentials?.status()
  return {
    kind,
    configuredProviders: status?.configuredProviders ?? [],
    encryptionAvailable: status?.encryptionAvailable ?? electronSecureStorage.isEncryptionAvailable(),
  }
}

export function saveMediaGenerationApiKey(
  kind: MediaGenerationKind,
  provider: MediaGenerationProviderId,
  apiKey: string
): void {
  if (!configService) throw new AppError('UNAVAILABLE', '媒体生成 Mod 配置服务尚未就绪。')
  if (kind === 'image') {
    if (!ImageGenerationProviderIds.includes(provider as ImageGenerationProviderId))
      throw new AppError('VALIDATION', `图片生成不支持服务 ${provider}。`)
    imageCredentials?.save(provider as ImageGenerationProviderId, apiKey)
    return
  }
  if (!VideoGenerationProviderIds.includes(provider as VideoGenerationProviderId))
    throw new AppError('VALIDATION', `视频生成不支持服务 ${provider}。`)
  videoCredentials?.save(provider as VideoGenerationProviderId, apiKey)
}
