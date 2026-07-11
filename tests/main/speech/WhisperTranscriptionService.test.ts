import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, test } from 'bun:test'

import { WhisperTranscriptionService } from '../../../src/main/storage/speech/WhisperTranscriptionService'

const tempDirs: string[] = []

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((path) => rm(path, { recursive: true, force: true })))
})

function minimalWavBase64(): string {
  const audio = Buffer.alloc(44)
  audio.write('RIFF', 0, 'ascii')
  audio.write('WAVE', 8, 'ascii')
  return audio.toString('base64')
}

describe('WhisperTranscriptionService', () => {
  test('writes bounded WAV input and returns the plugin transcript', async () => {
    let receivedLanguage = ''
    const service = new WhisperTranscriptionService({
      resolveRuntime: () => ({
        command: '/plugin/bin/whisper-cli',
        modelPath: '/plugin/models/ggml-small.bin',
        packageRoot: '/plugin',
        version: '1.8.6',
      }),
      createTempDir: async () => {
        const path = await mkdtemp(join(tmpdir(), 'velaros-whisper-service-'))
        tempDirs.push(path)
        return path
      },
      runCli: async (_runtime, _inputPath, outputPath, language) => {
        receivedLanguage = language
        await writeFile(`${outputPath}.txt`, '  你好，VelarOS。\n')
        return { exitCode: 0, stderr: '' }
      },
    })

    const result = await service.transcribe({
      audioBase64: minimalWavBase64(),
      locale: 'zh-CN',
    })

    expect(receivedLanguage).toBe('zh')
    expect(result).toEqual({ text: '你好，VelarOS。' })
  })

  test('rejects non-WAV input before launching the plugin', async () => {
    const service = new WhisperTranscriptionService({
      resolveRuntime: () => ({
        command: '/plugin/bin/whisper-cli',
        modelPath: '/plugin/models/ggml-small.bin',
        packageRoot: '/plugin',
        version: '1.8.6',
      }),
    })

    await expect(
      service.transcribe({ audioBase64: Buffer.from('not wav').toString('base64'), locale: 'zh-CN' })
    ).rejects.toThrow('WAV')
  })
})
