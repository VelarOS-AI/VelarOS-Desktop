import { readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { Log } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import type { ShellCommandResult } from '@velaros-ai/velaros/shell'
import type {
  SystemLocalSpeechTranscriptionRequest,
  SystemLocalSpeechTranscriptionResult,
} from '@velaros/ipc'

import type { WhisperRuntimeSpec } from '../../domain/types/ResourcesTypes'
import { createWhisperArguments, decodeWaveAudio } from '../../domain/rules/SpeechRules'

/** 定位、临时目录和受管命令执行由启动层注入。 */
export interface WhisperTranscriptionServiceOptions {
  resolveRuntime(): Nullable<WhisperRuntimeSpec>
  createTempDir(): Promise<string>
  runCli(
    runtime: WhisperRuntimeSpec,
    args: string[],
    signal: AbortSignal
  ): Promise<ShellCommandResult>
}

/** 单次本地转录；取消等待实际收尾，应用关闭后永久封闭准入。 */
export interface WhisperTranscriptionServiceApi {
  transcribe(
    request: SystemLocalSpeechTranscriptionRequest
  ): Promise<SystemLocalSpeechTranscriptionResult>
  interrupt(): Promise<void>
  dispose(): Promise<void>
}

export class WhisperTranscriptionService implements WhisperTranscriptionServiceApi {
  private readonly log = Log.tag('WhisperTranscriptionService')
  private active: Nullable<{
    controller: AbortController
    completion: Promise<SystemLocalSpeechTranscriptionResult>
  }> = null
  private closing: Nullable<Promise<void>> = null

  constructor(private readonly options: WhisperTranscriptionServiceOptions) {}

  public transcribe(
    request: SystemLocalSpeechTranscriptionRequest
  ): Promise<SystemLocalSpeechTranscriptionResult> {
    if (this.closing)
      return Promise.reject(new AppError('UNAVAILABLE', 'Speech service is closed.'))
    if (this.active)
      return Promise.reject(new AppError('CONFLICT', '本地语音识别正在处理上一段录音。'))
    const controller = new AbortController()
    // 回执先登记，再进入注入端口；同步重入也不能开始第二次转录。
    const completion = Promise.resolve()
      .then(() => this.run(request, controller.signal))
      .finally(() => {
        this.active = null
      })
    this.active = { controller, completion }
    return completion
  }

  public interrupt(): Promise<void> {
    const active = this.active
    if (!active) return Promise.resolve()
    const settled = Promise.allSettled([active.completion]).then(() => undefined)
    active.controller.abort()
    return settled
  }

  public dispose(): Promise<void> {
    if (this.closing) return this.closing
    const completion = Promise.withResolvers<void>()
    this.closing = completion.promise
    void this.interrupt().then(completion.resolve, completion.reject)
    return completion.promise
  }

  private async run(
    request: SystemLocalSpeechTranscriptionRequest,
    signal: AbortSignal
  ): Promise<SystemLocalSpeechTranscriptionResult> {
    signal.throwIfAborted()
    const runtime = this.options.resolveRuntime()
    if (!runtime) throw new AppError('NOT_FOUND', 'Whisper 本地语音插件未安装或已停用。')
    const audio = decodeWaveAudio(request.audioBase64)
    let tempDir: Nullable<string> = null
    let cleanupIncomplete = false
    try {
      tempDir = await this.options.createTempDir()
      const inputPath = join(tempDir, 'input.wav')
      const outputPath = join(tempDir, 'transcript')
      await writeFile(inputPath, audio, { signal })
      signal.throwIfAborted()
      const args = createWhisperArguments(runtime.modelPath, inputPath, outputPath, request.locale)
      const result = await this.options.runCli(runtime, args, signal).catch((error) => {
        signal.throwIfAborted()
        throw new AppError('UNKNOWN', '无法启动本地语音识别运行时。', error)
      })
      cleanupIncomplete = Boolean(result.cleanupIncomplete)
      signal.throwIfAborted()
      if (result.aborted)
        throw new DOMException('Speech transcription was cancelled.', 'AbortError')
      if (result.timedOut) throw new AppError('TIMEOUT', '本地语音识别超时。')
      if (!result.success || cleanupIncomplete) {
        throw new AppError('UNKNOWN', '本地语音识别失败。', undefined, {
          exitCode: result.exitCode,
          stderr: result.stderr.trim(),
          cleanupIncomplete,
        })
      }
      const text = await readFile(`${outputPath}.txt`, { encoding: 'utf8', signal })
      signal.throwIfAborted()
      return { text: text.trim() }
    } finally {
      if (tempDir && cleanupIncomplete) {
        // 尚未确认进程及管道收尾，保留它仍可能使用的私有目录。
        this.log.warn('语音进程未完整收尾，保留临时目录', { tempDir })
      } else if (tempDir) {
        await rm(tempDir, { recursive: true, force: true }).catch((error) => {
          this.log.warn('清理语音转写临时目录失败', { tempDir, error })
        })
      }
    }
  }
}
