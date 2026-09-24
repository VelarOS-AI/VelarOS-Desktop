import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'

import {
  ModulePluginResolver,
  WhisperRuntimeResolver,
} from '../../../../../src/main/platform/infrastructure/resources/ResourceResolvers'

async function put(path: string, text = '') {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, text)
}

test('SDK resource queries use live roots, current versions, real files and the same enablement state', async () => {
  const root = await mkdtemp(join(tmpdir(), 'sdk-resource-locator-'))
  try {
    let roots: string[] = []
    let disabled = false
    const locator = new ModulePluginResolver({
      directory: 'engine',
      moduleRelativePath: 'sdk/index.mjs',
      commandRelativePath: 'bin/engine',
      resourceRoots: () => roots,
      isDisabled: () => disabled,
    })
    const packageRoot = join(root, 'engine')
    await put(join(packageRoot, 'package.json'), '{"version":"1.0.0"}')
    await put(join(packageRoot, 'sdk/index.mjs'))
    await mkdir(join(packageRoot, 'bin/engine'), { recursive: true })
    assert.equal(locator.resolve(), null)
    roots = [root]
    assert.equal(locator.resolve(), null)
    await rm(join(packageRoot, 'bin/engine'), { recursive: true })
    await put(join(packageRoot, 'bin/engine'))
    assert.deepEqual(locator.resolve(), {
      packageRoot,
      moduleEntry: join(packageRoot, 'sdk/index.mjs'),
      command: join(packageRoot, 'bin/engine'),
      version: '1.0.0',
    })
    disabled = true
    assert.equal(locator.resolve(), null)
    assert.equal(locator.resolveIgnoringDisabled()?.packageRoot, packageRoot)
    disabled = false
    await put(join(packageRoot, 'package.json'), '{"version":"2.0.0"}')
    assert.equal(locator.resolve()?.version, '2.0.0')
    roots = []
    assert.equal(locator.resolve(), null)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

for (const platform of ['darwin', 'linux', 'win32']) {
  void test(`Whisper requires both the ${platform} CLI and model, and respects live enablement`, async () => {
    const root = await mkdtemp(join(tmpdir(), 'whisper-resource-locator-'))
    try {
      let disabled = false
      const locator = new WhisperRuntimeResolver({
        platform,
        arch: 'x64',
        resourceRoots: () => [root],
        isDisabled: () => disabled,
      })
      const packageRoot = join(root, 'whisper', `whisper-${platform}-x64`)
      const command = join(
        packageRoot,
        'bin',
        platform === 'win32' ? 'whisper-cli.exe' : 'whisper-cli'
      )
      const modelPath = join(packageRoot, 'models', 'ggml-small.bin')
      await put(command)
      await put(join(packageRoot, 'package.json'), '{"version":"1.0.0"}')
      assert.equal(locator.resolve(), null)
      await mkdir(modelPath, { recursive: true })
      assert.equal(locator.resolve(), null)
      await rm(modelPath, { recursive: true })
      await put(modelPath)
      assert.deepEqual(locator.resolve(), { packageRoot, command, modelPath, version: '1.0.0' })
      disabled = true
      assert.equal(locator.resolve(), null)
      assert.equal(locator.resolveIgnoringDisabled()?.modelPath, modelPath)
      disabled = false
      assert.equal(locator.resolve()?.command, command)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
}
