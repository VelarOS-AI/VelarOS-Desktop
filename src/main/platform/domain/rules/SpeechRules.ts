import { IpcChannel, type IpcRequestChannel } from '@velaros/ipc'
import type { IpcRequestArgsSchema } from '../../adapters/ipc/types'
import { z } from 'zod'
import { single } from '../../adapters/ipc/schemaPrimitives'

import { AppError } from '@velaros-ai/core/error'

const MaxAudioBytes = 6 * 1024 * 1024

/** 校验录音大小和 WAV 容器标识，返回转录输入字节。 */
export function decodeWaveAudio(audioBase64: string): Buffer {
  const audio = Buffer.from(audioBase64, 'base64')
  if (!audio.byteLength || audio.byteLength > MaxAudioBytes) {
    throw new AppError('VALIDATION', '语音录音为空或超过大小限制。')
  }
  if (
    audio.subarray(0, 4).toString('ascii') !== 'RIFF' ||
    audio.subarray(8, 12).toString('ascii') !== 'WAVE'
  ) {
    throw new AppError('VALIDATION', '语音录音不是有效的 WAV 数据。')
  }
  return audio
}

/** 参数逐项交给原生执行器；路径中的空格和 shell 符号保持字面值。 */
export function createWhisperArguments(
  modelPath: string,
  inputPath: string,
  outputPath: string,
  locale: string
): string[] {
  const language = locale.trim().toLowerCase().split('-')[0]
  return [
    '--model',
    modelPath,
    '--file',
    inputPath,
    '--language',
    language && /^[a-z]{2,3}$/.test(language) ? language : 'auto',
    '--output-txt',
    '--output-file',
    outputPath,
    '--no-prints',
    '--no-timestamps',
  ]
}

export const SystemLocalSpeechTranscriptionRequestSchema = z.looseObject({
  audioBase64: z
    .string()
    .min(60)
    .max(8 * 1024 * 1024),
  locale: z.string().trim().min(2).max(32),
})

export const SpeechIpcRequestArgSchemas = {
  [IpcChannel.System_TranscribeLocalSpeech]: single(SystemLocalSpeechTranscriptionRequestSchema),
} satisfies Partial<Record<IpcRequestChannel, IpcRequestArgsSchema>>
