import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, test } from 'bun:test'

import { appResourceRuntime } from '@velaros/core'

import { WhisperRuntimeResolver } from '../../../src/main/storage/speech/WhisperRuntimeResolver'

const tempDirs: string[] = []
const initialDisabledPlugins = appResourceRuntime.disabledPlugins()

afterEach(async () => {
  appResourceRuntime.setDisabledPlugins(initialDisabledPlugins)
  await Promise.all(tempDirs.splice(0).map((path) => rm(path, { recursive: true, force: true })))
})

async function createRuntimeRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'velaros-whisper-resolver-'))
  tempDirs.push(root)
  const packageRoot = join(root, 'whisper', 'whisper-darwin-arm64')
  await mkdir(join(packageRoot, 'bin'), { recursive: true })
  await mkdir(join(packageRoot, 'models'), { recursive: true })
  await writeFile(join(packageRoot, 'bin', 'whisper-cli'), '')
  await writeFile(join(packageRoot, 'models', 'ggml-small.bin'), '')
  await writeFile(
    join(packageRoot, 'package.json'),
    JSON.stringify({ name: 'whisper-darwin-arm64', version: '1.8.6' })
  )
  return root
}

describe('WhisperRuntimeResolver', () => {
  test('resolves the CLI and multilingual small model from a plugin resource root', async () => {
    appResourceRuntime.setDisabledPlugins([])
    const root = await createRuntimeRoot()
    const runtime = new WhisperRuntimeResolver({
      resourceRoots: [root],
      platform: 'darwin',
      arch: 'arm64',
    }).resolve()

    expect(runtime).not.toBeNull()
    expect(runtime?.version).toBe('1.8.6')
    expect(runtime?.command).toEndWith('/bin/whisper-cli')
    expect(runtime?.modelPath).toEndWith('/models/ggml-small.bin')
  })

  test('honors the plugin disabled state', async () => {
    const root = await createRuntimeRoot()
    appResourceRuntime.setDisabledPlugins(['whisper'])
    const resolver = new WhisperRuntimeResolver({
      resourceRoots: [root],
      platform: 'darwin',
      arch: 'arm64',
    })

    expect(resolver.resolve()).toBeNull()
    expect(resolver.resolveIgnoringDisabled()).not.toBeNull()
  })
})
