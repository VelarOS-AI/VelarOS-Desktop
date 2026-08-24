import { AppError } from '@velaros-ai/core/error'
import { z } from 'zod'

import { renderParameterDescription as parameterDescription } from '../../../../main/tools/ToolDescription'
import { defineVelaTool } from '../../../../main/tools/ToolTypes'
import type { GeneratedMediaResult } from '../../../image-generation/shared'
import {
  generateVideoWithProvider,
  persistGeneratedMedia,
  readVideoGenerationRuntimeConfig,
  VideoProviderLabels,
} from '../../../image-generation/shared/main'
import { VideoGenerationModId } from '../../identity'

type RuntimeProgressContext = {
  emitProgress?: (chunk: string) => void
  updateMetadata?: (payload: {
    title?: string
    metadata?: Record<string, unknown>
  }) => void
}

export function createVideoGenerationTools() {
  const generateVideo = defineVelaTool<{ prompt: string }>({
    name: 'media:generate_video',
    role: 'create',
    category: 'video-generation',
    summary: '根据清晰的镜头目标生成一段短视频，并保存到受控的 Mod 数据目录。',
    suitable: ['用户明确要求生成短视频，并已说明主体、动作和镜头方向。'],
    forbidden: [
      '主体、动作、场景或镜头语言仍有明显分叉时，不要猜；先用 interaction:ask_user 或 interaction:show_action_cards 澄清。',
      '不要承诺精确字幕、长篇叙事、完整配音或逐帧可控；当前工具面向单段短视频。',
      '不要把结果自动上传、发布或转发给第三方。',
    ],
    usage: ['传入完整 prompt；厂商、画幅、时长和清晰度使用视频生成 Mod 设置。'],
    examples: [
      {
        prompt:
          '一只橘猫在雨后的霓虹巷口缓慢走向镜头，低机位跟拍，浅景深，电影感冷暖对比，无文字无标志。',
      },
    ],
    notes: [
      '一次调用只生成一段短视频。',
      '聊天页显示生成状态；完成后显示封面式卡片，点击播放按钮交给系统播放器。',
    ],
    schema: z.object({
      prompt: z
        .string()
        .trim()
        .min(3)
        .max(4_000)
        .describe(
          parameterDescription({
            description: '完整的视频生成提示词。',
            notes: ['写清主体、动作、场景、镜头运动、光线、风格和必须避免的内容。'],
          })
        ),
    }),
    permissions: ['network'],
    isConcurrencySafe: () => true,
    execute: async ({ prompt }, ctx): Promise<GeneratedMediaResult> => {
      const config = readVideoGenerationRuntimeConfig()
      const providerLabel = VideoProviderLabels[config.provider]
      const progress = ctx as typeof ctx & RuntimeProgressContext
      const timeoutSignal = AbortSignal.timeout(config.requestTimeoutMs)
      const signal = AbortSignal.any([ctx.abortSignal, timeoutSignal])
      const update = (stage: string, detail: string): void => {
        progress.emitProgress?.(detail)
        progress.updateMetadata?.({
          title: stage === 'downloading' ? '正在保存视频' : '正在生成视频',
          metadata: {
            mediaKind: 'video',
            stage,
            detail,
            provider: config.provider,
            providerLabel,
            prompt,
            aspectRatio: config.aspectRatio,
            durationSeconds: config.durationSeconds,
          },
        })
      }

      update('generating', `${providerLabel} 正在生成`)
      try {
        const generated = await generateVideoWithProvider(prompt, config, signal, update)
        update('downloading', '正在将视频保存到本机')
        const file = await persistGeneratedMedia(
          VideoGenerationModId,
          'video',
          generated,
          signal
        )
        return {
          ok: true,
          media: {
            kind: 'video',
            ...file,
            mediaType: generated.mediaType,
            provider: config.provider,
            providerLabel,
            model: generated.model,
            prompt,
            aspectRatio: config.aspectRatio,
            durationSeconds: config.durationSeconds,
          },
        }
      } catch (error) {
        if (signal.aborted)
          throw new AppError(
            'TIMEOUT',
            ctx.abortSignal.aborted ? '视频生成已取消。' : '视频生成超时，请稍后重试。'
          )
        throw error
      }
    },
  })

  return { [generateVideo.name]: generateVideo }
}
