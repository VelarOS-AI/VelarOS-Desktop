import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Log } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { TimerScope } from '@velaros-ai/core/utils/TimerScope'

import type { SystemLocalSpeechTranscriptionRequest } from '@velaros/ipc'
import { type SystemLocalSpeechTranscriptionResult } from '@velaros/ipc'

import {
  whisperRuntimeResolver,
  type WhisperRuntimeSpec,
} from './WhisperRuntimeResolver'

const MaxAudioBytes = 6 * 1024 * 1024
const MaxProcessOutputBytes = 512 * 1024
const TranscriptionTimeoutMs = 180_000
const ForceKillDelayMs = 1_000

interface WhisperCliRunResult {
  exitCode: number
  stderr: string
}

type WhisperCliRunner = (
  runtime: WhisperRuntimeSpec,
  inputPath: string,
  outputPath: string,
  language: string
) => Promise<WhisperCliRunResult>

interface WhisperTranscriptionServiceDependencies {
  resolveRuntime?: () => Nullable<WhisperRuntimeSpec>
  runCli?: WhisperCliRunner
  createTempDir?: () => Promise<string>
}

function appendBoundedChunk(chunks: Buffer[], chunk: Buffer | string): void {
  const currentBytes = chunks.reduce((total, item) => total + item.length, 0)
  if (currentBytes >= MaxProcessOutputBytes) return
  chunks.push(Buffer.from(chunk).subarray(0, MaxProcessOutputBytes - currentBytes))
}

const defaultWhisperCliRunner: WhisperCliRunner = (runtime, inputPath, outputPath, language) =>
  new Promise((resolvePromise, reject) => {
    const child = spawn(
      runtime.command,
      [
        '--model',
        runtime.modelPath,
        '--file',
        inputPath,
        '--language',
        language,
        '--output-txt',
        '--output-file',
        outputPath,
        '--no-prints',
        '--no-timestamps',
      ],
      {
        cwd: runtime.packageRoot,
        env: process.env,
        stdio: ['ignore', 'ignore', 'pipe'],
      }
    )
    const stderrChunks: Buffer[] = []
    const timers = new TimerScope({ name: 'WhisperCliRunner' })
    const forceKillTimers = new TimerScope({ name: 'WhisperCliRunner.forceKill' })
    let settled = false
    let childClosed = false

    const settle = (finish: () => void): void => {
      if (settled) return
      settled = true
      timers.dispose()
      finish()
    }

    timers.after(
      TranscriptionTimeoutMs,
      () => {
        child.kill('SIGTERM')
        forceKillTimers.after(
          ForceKillDelayMs,
          () => {
            if (!childClosed) child.kill('SIGKILL')
          },
          { label: 'whisper-cli-force-kill', unref: true }
        )
        settle(() => reject(new AppError('TIMEOUT', '本地语音识别超时。')))
      },
      { label: 'whisper-cli-timeout', unref: true }
    )

    child.stderr.on('data', (chunk) => appendBoundedChunk(stderrChunks, chunk))
    child.on('error', (error) => {
      childClosed = true
      forceKillTimers.dispose()
      settle(() => reject(new AppError('UNKNOWN', '无法启动本地语音识别运行时。', error)))
    })
    child.on('close', (exitCode) => {
      childClosed = true
      forceKillTimers.dispose()
      settle(() =>
        resolvePromise({
          exitCode: exitCode ?? 1,
          stderr: Buffer.concat(stderrChunks).toString('utf8'),
        })
      )
    })
  })

/** 调用按需安装的 whisper.cpp 插件完成一次有界的本地 WAV 转写。 */
class WhisperTranscriptionService {
  private readonly resolveRuntime: () => Nullable<WhisperRuntimeSpec>
  private readonly runCli: WhisperCliRunner
  private readonly createTempDir: () => Promise<string>
  private busy = false

  constructor(dependencies: WhisperTranscriptionServiceDependencies = {}) {
    this.resolveRuntime = dependencies.resolveRuntime ?? (() => whisperRuntimeResolver.resolve())
    this.runCli = dependencies.runCli ?? defaultWhisperCliRunner
    this.createTempDir =
      dependencies.createTempDir ?? (() => mkdtemp(join(tmpdir(), 'velaros-whisper-')))
  }

  public async transcribe(
    request: SystemLocalSpeechTranscriptionRequest
  ): Promise<SystemLocalSpeechTranscriptionResult> {
    if (this.busy) throw new AppError('CONFLICT', '本地语音识别正在处理上一段录音。')

    const runtime = this.resolveRuntime()
    if (!runtime) throw new AppError('NOT_FOUND', 'Whisper 本地语音插件未安装或已停用。')

    const audio = this.decodeAudio(request.audioBase64)
    this.busy = true
    let tempDir: Nullable<string> = null

    try {
      tempDir = await this.createTempDir()
      const inputPath = join(tempDir, 'input.wav')
      const outputPath = join(tempDir, 'transcript')
      await writeFile(inputPath, audio)
      const result = await this.runCli(
        runtime,
        inputPath,
        outputPath,
        this.normalizeLanguage(request.locale)
      )
      if (result.exitCode !== 0) {
        throw new AppError('UNKNOWN', '本地语音识别失败。', undefined, {
          exitCode: result.exitCode,
          stderr: result.stderr.trim(),
        })
      }

      const text = (await readFile(`${outputPath}.txt`, 'utf8')).trim()
      return { text }
    } finally {
      this.busy = false
      if (tempDir) {
        await rm(tempDir, { recursive: true, force: true }).catch((error) => {
          Log.tag('WhisperTranscriptionService').warn('清理语音转写临时目录失败', {
            tempDir,
            error,
          })
        })
      }
    }
  }

  private decodeAudio(audioBase64: string): Buffer {
    const audio = Buffer.from(audioBase64, 'base64')
    if (!audio.byteLength || audio.byteLength > MaxAudioBytes) {
      throw new AppError('VALIDATION', '语音录音为空或超过大小限制。')
    }
    const hasRiffHeader = audio.subarray(0, 4).toString('ascii') === 'RIFF'
    const hasWaveHeader = audio.subarray(8, 12).toString('ascii') === 'WAVE'
    if (!hasRiffHeader || !hasWaveHeader) {
      throw new AppError('VALIDATION', '语音录音不是有效的 WAV 数据。')
    }
    return audio
  }

  private normalizeLanguage(locale: string): string {
    const language = locale.trim().toLowerCase().split('-')[0]
    return language && /^[a-z]{2,3}$/.test(language) ? language : 'auto'
  }
}

export {
  type WhisperCliRunner,
  WhisperTranscriptionService,
  type WhisperTranscriptionServiceDependencies,
}
