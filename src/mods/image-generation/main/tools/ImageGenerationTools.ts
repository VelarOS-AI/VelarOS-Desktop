import { AppError } from '@velaros-ai/core/error'
import { z } from 'zod'

import { renderParameterDescription as parameterDescription } from '../../../../main/tools/ToolDescription'
import { defineVelaTool } from '../../../../main/tools/ToolTypes'
import { ImageGenerationModId } from '../../identity'
import type { GeneratedMediaResult } from '../../shared/contracts'
import { persistGeneratedMedia } from '../../shared/main/MediaFiles'
import {
  generateImageWithProvider,
  ImageProviderLabels,
} from '../../shared/main/MediaProviders'
import { readImageGenerationRuntimeConfig } from '../../shared/main/MediaRuntime'

type RuntimeProgressContext = {
  emitProgress?: (chunk: string) => void
  updateMetadata?: (payload: {
    title?: string
    metadata?: Record<string, unknown>
  }) => void
}

export function createImageGenerationTools() {
  const generateImage = defineVelaTool<{ prompt: string }>({
    name: 'media:generate_image',
    role: 'create',
    category: 'image-generation',
    summary: '根据清晰的视觉目标生成一张图片，并保存到受控的 Mod 数据目录。',
    suitable: ['用户明确要求生成、绘制或制作图片，并且关键视觉目标已经足够明确。'],
    forbidden: [
      '目标的主体、用途或风格仍会显著改变结果时，不要猜；先用 interaction:ask_user 或 interaction:show_action_cards 澄清。',
      '不要用本工具编辑已有图片；当前版本只支持从文本生成新图片。',
    ],
    usage: ['传入一段完整 prompt；服务、画幅和质量使用图片生成 Mod 设置。'],
    examples: [
      {
        prompt:
          '为独立咖啡店制作一张横版海报：清晨暖光、木质吧台、手冲咖啡特写、写实摄影、画面不含文字。',
      },
    ],
    notes: [
      '一次调用只生成一张图片。',
      '生成期间聊天页会显示状态卡；完成后图片直接出现在同一张卡中。',
    ],
    schema: z.object({
      prompt: z
        .string()
        .trim()
        .min(3)
        .max(4_000)
        .describe(
          parameterDescription({
            description: '完整的图片生成提示词。',
            notes: ['写清主体、环境、构图、光线、风格和必须避免的内容。'],
          })
        ),
    }),
    permissions: ['network'],
    isConcurrencySafe: () => true,
    execute: async ({ prompt }, ctx): Promise<GeneratedMediaResult> => {
      const config = readImageGenerationRuntimeConfig()
      const providerLabel = ImageProviderLabels[config.provider]
      const progress = ctx as typeof ctx & RuntimeProgressContext
      const timeoutSignal = AbortSignal.timeout(config.requestTimeoutMs)
      const signal = AbortSignal.any([ctx.abortSignal, timeoutSignal])
      const update = (stage: string, detail: string): void => {
        progress.emitProgress?.(detail)
        progress.updateMetadata?.({
          title: stage === 'downloading' ? '正在保存图片' : '正在生成图片',
          metadata: {
            mediaKind: 'image',
            stage,
            detail,
            provider: config.provider,
            providerLabel,
            prompt,
            aspectRatio: config.aspectRatio,
          },
        })
      }

      update('generating', `${providerLabel} 正在生成`)
      try {
        const generated = await generateImageWithProvider(prompt, config, signal, update)
        update('downloading', '正在将图片保存到本机')
        const file = await persistGeneratedMedia(
          ImageGenerationModId,
          'image',
          generated,
          signal
        )
        return {
          ok: true,
          media: {
            kind: 'image',
            ...file,
            mediaType: generated.mediaType,
            provider: config.provider,
            providerLabel,
            model: generated.model,
            prompt,
            aspectRatio: config.aspectRatio,
          },
        }
      } catch (error) {
        if (signal.aborted)
          throw new AppError(
            'TIMEOUT',
            ctx.abortSignal.aborted ? '图片生成已取消。' : '图片生成超时，请稍后重试。'
          )
        throw error
      }
    },
  })

  return { [generateImage.name]: generateImage }
}
