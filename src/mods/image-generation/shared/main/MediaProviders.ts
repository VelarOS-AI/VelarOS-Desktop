import { AppError } from '@velaros-ai/core/error'
import { TimerScope } from '@velaros-ai/core/utils/TimerScope'

import type { ImageGenerationProviderId, VideoGenerationProviderId } from '@velaros/ipc'

import type { VideoGenerationRuntimeConfig } from '../../../video-generation/contracts'
import type {
  ImageGenerationAspectRatio,
  ImageGenerationQuality,
  ImageGenerationRuntimeConfig,
} from '../../contracts'
import type { ProviderBinaryResult } from '../contracts'

import { readImageGenerationApiKey, readVideoGenerationApiKey } from './MediaRuntime'

export const ImageProviderLabels = Object.freeze({
  openai: 'OpenAI',
  google: 'Google Gemini',
  runway: 'Runway',
  stability: 'Stability AI',
} satisfies Record<ImageGenerationProviderId, string>)

export const VideoProviderLabels = Object.freeze({
  google: 'Google Veo',
  runway: 'Runway',
} satisfies Record<VideoGenerationProviderId, string>)

type ProgressReporter = (stage: string, detail: string) => void

function asRecord(value: unknown): Nullable<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function readString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function readRecord(value: unknown, key: string): Nullable<Record<string, unknown>> {
  return asRecord(asRecord(value)?.[key])
}

function readArray(value: unknown, key: string): readonly unknown[] {
  const candidate = asRecord(value)?.[key]
  return Array.isArray(candidate) ? candidate : []
}

function firstString(value: unknown, paths: ReadonlyArray<readonly string[]>): string {
  for (const path of paths) {
    let current = value
    for (const part of path) current = asRecord(current)?.[part]
    const result = readString(current)
    if (result) return result
  }
  return ''
}

function findStringByKeys(
  value: unknown,
  keys: readonly string[],
  depth = 0
): string {
  if (depth > 7) return ''
  const record = asRecord(value)
  if (record) {
    for (const key of keys) {
      const candidate = readString(record[key])
      if (candidate) return candidate
    }
    for (const child of Object.values(record)) {
      const candidate = findStringByKeys(child, keys, depth + 1)
      if (candidate) return candidate
    }
  }
  if (Array.isArray(value)) {
    for (const child of value.slice(0, 20)) {
      const candidate = findStringByKeys(child, keys, depth + 1)
      if (candidate) return candidate
    }
  }
  return ''
}

async function providerJson(
  providerLabel: string,
  url: string,
  init: RequestInit,
  signal: AbortSignal
): Promise<unknown> {
  const response = await fetch(url, { ...init, signal })
  const text = await response.text()
  let payload: unknown = null
  try {
    payload = text ? JSON.parse(text) : null
  } catch {
    // arch-guard:silent-catch-ok 非 JSON 错误会在下面按截断文本呈现。
  }
  if (!response.ok) {
    const message =
      firstString(payload, [
        ['error', 'message'],
        ['error'],
        ['message'],
      ]) || text.slice(0, 800)
    throw new AppError(
      'UNAVAILABLE',
      `${providerLabel} 请求失败（HTTP ${response.status}）：${message || '没有错误正文'}`
    )
  }
  return payload
}

function requireKey(providerLabel: string, key: string): string {
  if (key) return key
  throw new AppError('VALIDATION', `${providerLabel} 需要 API key；请先打开对应 Mod 设置页配置。`)
}

async function waitForPoll(milliseconds: number, signal: AbortSignal): Promise<void> {
  await TimerScope.sleep(milliseconds, { label: 'MediaGeneration.providerPoll', signal })
}

async function pollRunwayTask(
  id: string,
  key: string,
  signal: AbortSignal,
  report: ProgressReporter
): Promise<unknown> {
  let attempt = 0
  while (true) {
    attempt += 1
    await waitForPoll(5_000, signal)
    const payload = await providerJson(
      'Runway',
      `https://api.dev.runwayml.com/v1/tasks/${encodeURIComponent(id)}`,
      {
        headers: {
          Authorization: `Bearer ${key}`,
          'X-Runway-Version': '2024-11-06',
        },
      },
      signal
    )
    const status = readString(asRecord(payload)?.status).toUpperCase()
    if (status === 'SUCCEEDED') return payload
    if (status === 'FAILED' || status === 'CANCELED') {
      const reason = findStringByKeys(payload, ['failure', 'error', 'message'])
      throw new AppError('UNAVAILABLE', `Runway 生成${status === 'FAILED' ? '失败' : '已取消'}：${reason || '未提供原因'}`)
    }
    report('generating', `Runway 正在生成 · 第 ${attempt} 次检查`)
  }
}

function openAiSize(ratio: ImageGenerationAspectRatio): string {
  if (ratio === '2:3' || ratio === '9:16') return '1024x1536'
  if (ratio === '3:2' || ratio === '16:9') return '1536x1024'
  return '1024x1024'
}

function runwayImageRatio(ratio: ImageGenerationAspectRatio): string {
  if (ratio === '9:16') return '1080:1920'
  if (ratio === '16:9') return '1920:1080'
  if (ratio === '1:1') return '1024:1024'
  throw new AppError('VALIDATION', `Runway Gen-4 Image 不支持画幅 ${ratio}。`)
}

async function generateOpenAiImage(
  prompt: string,
  ratio: ImageGenerationAspectRatio,
  quality: ImageGenerationQuality,
  signal: AbortSignal
): Promise<ProviderBinaryResult> {
  const key = requireKey('OpenAI', readImageGenerationApiKey('openai'))
  const payload = await providerJson(
    'OpenAI',
    'https://api.openai.com/v1/images/generations',
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'gpt-image-2',
        prompt,
        size: openAiSize(ratio),
        quality: quality === 'high' ? 'high' : 'medium',
        output_format: 'png',
      }),
    },
    signal
  )
  const first = asRecord(readArray(payload, 'data')[0])
  const base64 = readString(first?.b64_json)
  if (!base64) throw new AppError('UNAVAILABLE', 'OpenAI 没有返回图片数据。')
  return {
    bytes: Buffer.from(base64, 'base64'),
    mediaType: 'image/png',
    extension: 'png',
    model: 'gpt-image-2',
  }
}

async function generateGoogleImage(
  prompt: string,
  ratio: ImageGenerationAspectRatio,
  quality: ImageGenerationQuality,
  signal: AbortSignal
): Promise<ProviderBinaryResult> {
  const key = requireKey('Google Gemini', readImageGenerationApiKey('google'))
  const payload = await providerJson(
    'Google Gemini',
    'https://generativelanguage.googleapis.com/v1beta/interactions',
    {
      method: 'POST',
      headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'gemini-3.1-flash-image',
        input: prompt,
        response_format: {
          type: 'image',
          mime_type: 'image/png',
          aspect_ratio: ratio,
          image_size: quality === 'high' ? '2K' : '1K',
        },
      }),
    },
    signal
  )
  const base64 = findStringByKeys(payload, ['data', 'b64_json', 'base64'])
  if (!base64) throw new AppError('UNAVAILABLE', 'Google Gemini 没有返回图片数据。')
  return {
    bytes: Buffer.from(base64, 'base64'),
    mediaType: 'image/png',
    extension: 'png',
    model: 'gemini-3.1-flash-image',
  }
}

async function generateRunwayImage(
  prompt: string,
  ratio: ImageGenerationAspectRatio,
  signal: AbortSignal,
  report: ProgressReporter
): Promise<ProviderBinaryResult> {
  const key = requireKey('Runway', readImageGenerationApiKey('runway'))
  const created = await providerJson(
    'Runway',
    'https://api.dev.runwayml.com/v1/text_to_image',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${key}`,
        'X-Runway-Version': '2024-11-06',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ model: 'gen4_image', promptText: prompt, ratio: runwayImageRatio(ratio) }),
    },
    signal
  )
  const id = readString(asRecord(created)?.id)
  if (!id) throw new AppError('UNAVAILABLE', 'Runway 没有返回任务 id。')
  report('queued', 'Runway 已接收任务')
  const completed = await pollRunwayTask(id, key, signal, report)
  const output = asRecord(completed)?.output
  const url =
    findStringByKeys(output, ['url', 'uri']) || readString((Array.isArray(output) ? output : [])[0])
  if (!url) throw new AppError('UNAVAILABLE', 'Runway 任务完成但没有返回图片地址。')
  return { url, mediaType: 'image/png', extension: 'png', model: 'gen4_image' }
}

async function generateStabilityImage(
  prompt: string,
  ratio: ImageGenerationAspectRatio,
  signal: AbortSignal
): Promise<ProviderBinaryResult> {
  const key = requireKey('Stability AI', readImageGenerationApiKey('stability'))
  const form = new FormData()
  form.set('prompt', prompt)
  form.set('aspect_ratio', ratio)
  form.set('output_format', 'png')
  const response = await fetch('https://api.stability.ai/v2beta/stable-image/generate/core', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, Accept: 'image/*' },
    body: form,
    signal,
  })
  if (!response.ok) {
    const body = (await response.text()).slice(0, 800)
    throw new AppError('UNAVAILABLE', `Stability AI 请求失败（HTTP ${response.status}）：${body}`)
  }
  return {
    bytes: new Uint8Array(await response.arrayBuffer()),
    mediaType: 'image/png',
    extension: 'png',
    model: 'stable-image-core',
  }
}

export async function generateImageWithProvider(
  prompt: string,
  config: ImageGenerationRuntimeConfig,
  signal: AbortSignal,
  report: ProgressReporter
): Promise<ProviderBinaryResult> {
  switch (config.provider) {
    case 'openai':
      return generateOpenAiImage(prompt, config.aspectRatio, config.quality, signal)
    case 'google':
      return generateGoogleImage(prompt, config.aspectRatio, config.quality, signal)
    case 'runway':
      return generateRunwayImage(prompt, config.aspectRatio, signal, report)
    case 'stability':
      return generateStabilityImage(prompt, config.aspectRatio, signal)
  }
}

async function pollGoogleOperation(
  operationName: string,
  key: string,
  signal: AbortSignal,
  report: ProgressReporter
): Promise<unknown> {
  let attempt = 0
  while (true) {
    attempt += 1
    await waitForPoll(5_000, signal)
    const payload = await providerJson(
      'Google Veo',
      `https://generativelanguage.googleapis.com/v1beta/${operationName.replace(/^\//u, '')}`,
      { headers: { 'x-goog-api-key': key } },
      signal
    )
    if (asRecord(payload)?.done === true) {
      const error = readRecord(payload, 'error')
      if (error)
        throw new AppError(
          'UNAVAILABLE',
          `Google Veo 生成失败：${readString(error.message) || '未提供原因'}`
        )
      return payload
    }
    report('generating', `Google Veo 正在生成 · 第 ${attempt} 次检查`)
  }
}

async function generateGoogleVideo(
  prompt: string,
  config: VideoGenerationRuntimeConfig,
  signal: AbortSignal,
  report: ProgressReporter
): Promise<ProviderBinaryResult> {
  const key = requireKey('Google Veo', readVideoGenerationApiKey('google'))
  const model = 'veo-3.1-generate-preview'
  const created = await providerJson(
    'Google Veo',
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:predictLongRunning`,
    {
      method: 'POST',
      headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        instances: [{ prompt }],
        parameters: {
          aspectRatio: config.aspectRatio,
          durationSeconds: String(config.durationSeconds),
          resolution: config.resolution,
        },
      }),
    },
    signal
  )
  const operationName = readString(asRecord(created)?.name)
  if (!operationName) throw new AppError('UNAVAILABLE', 'Google Veo 没有返回任务 id。')
  report('queued', 'Google Veo 已接收任务')
  const completed = await pollGoogleOperation(operationName, key, signal, report)
  const url = findStringByKeys(completed, ['uri', 'url'])
  if (!url) throw new AppError('UNAVAILABLE', 'Google Veo 任务完成但没有返回视频地址。')
  return {
    url,
    downloadHeaders: { 'x-goog-api-key': key },
    mediaType: 'video/mp4',
    extension: 'mp4',
    model,
  }
}

async function generateRunwayVideo(
  prompt: string,
  config: VideoGenerationRuntimeConfig,
  signal: AbortSignal,
  report: ProgressReporter
): Promise<ProviderBinaryResult> {
  const key = requireKey('Runway', readVideoGenerationApiKey('runway'))
  const model = 'gen4.5'
  const created = await providerJson(
    'Runway',
    'https://api.dev.runwayml.com/v1/text_to_video',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${key}`,
        'X-Runway-Version': '2024-11-06',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        promptText: prompt,
        ratio: config.aspectRatio === '9:16' ? '720:1280' : '1280:720',
        duration: config.durationSeconds,
      }),
    },
    signal
  )
  const id = readString(asRecord(created)?.id)
  if (!id) throw new AppError('UNAVAILABLE', 'Runway 没有返回任务 id。')
  report('queued', 'Runway 已接收任务')
  const completed = await pollRunwayTask(id, key, signal, report)
  const output = asRecord(completed)?.output
  const url = findStringByKeys(output, ['url', 'uri']) ||
    readString((Array.isArray(output) ? output : [])[0])
  if (!url) throw new AppError('UNAVAILABLE', 'Runway 任务完成但没有返回视频地址。')
  return { url, mediaType: 'video/mp4', extension: 'mp4', model }
}

export async function generateVideoWithProvider(
  prompt: string,
  config: VideoGenerationRuntimeConfig,
  signal: AbortSignal,
  report: ProgressReporter
): Promise<ProviderBinaryResult> {
  return config.provider === 'google'
    ? generateGoogleVideo(prompt, config, signal, report)
    : generateRunwayVideo(prompt, config, signal, report)
}
