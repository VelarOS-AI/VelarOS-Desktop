// 用途：验证网页 Agent 扩展只接受显式输入，并能从正式 zip 制品生成资源插件。
import assert from 'node:assert/strict'
import { afterEach, describe, it } from 'node:test'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import JSZip from 'jszip'

import { WebAgentBridgeInput } from '../../../../scripts/build/webAgentBridgeInput.mjs'
import { WebAgentBridgeResourcePackager } from '../../../../scripts/build/webAgentBridgeResourcePackager.mjs'

const temporaryDirectories = []

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) =>
      rm(directory, { force: true, recursive: true })
    )
  )
})

describe('WebAgentBridgeInput', () => {
  it('keeps local source integration disabled unless explicitly configured', () => {
    const input = new WebAgentBridgeInput({
      environment: {},
      repositoryRoot: '/desktop',
    })

    assert.equal(input.hotReloadRequested(), false)
    assert.throws(
      () => input.requireResourceInput(),
      /VELAROS_WEB_AGENT_BRIDGE_ARTIFACT/u
    )
  })

  it('resolves an explicit source relative to the Desktop repository', () => {
    const input = new WebAgentBridgeInput({
      environment: {
        VELAROS_WEB_AGENT_BRIDGE_SOURCE: 'integration/extension',
      },
      repositoryRoot: '/desktop',
    })

    assert.equal(input.hotReloadRequested(), true)
    assert.equal(
      input.requireHotReloadSource(),
      '/desktop/integration/extension'
    )
  })
})

describe('WebAgentBridgeResourcePackager', () => {
  it('materializes a released zip with matching manifest identity', async () => {
    const fixture = await createFixture()
    const archive = new JSZip()
    archive.file(
      'manifest.json',
      JSON.stringify({ manifest_version: 3, version: '0.8.0' })
    )
    archive.file('background.js', 'export const ready = true\n')
    await writeFile(fixture.artifact, await archive.generateAsync({ type: 'nodebuffer' }))

    await new WebAgentBridgeResourcePackager({
      packageRoot: fixture.packageRoot,
      plugin: { id: 'web-agent-bridge', version: '0.8.0' },
      resourceInput: { kind: 'artifact', path: fixture.artifact },
    }).package()

    const runtimeManifest = JSON.parse(
      await readFile(join(fixture.packageRoot, 'package.json'), 'utf8')
    )
    assert.equal(runtimeManifest.version, '0.8.0')
    assert.equal(runtimeManifest.velaros.pluginId, 'web-agent-bridge')
    assert.equal(
      await readFile(
        join(fixture.packageRoot, 'extension/background.js'),
        'utf8'
      ),
      'export const ready = true\n'
    )
  })

  it('rejects archive entries that escape the extension root', async () => {
    const fixture = await createFixture()
    const archive = new JSZip()
    archive.file('../manifest.json', '{}')
    await writeFile(fixture.artifact, await archive.generateAsync({ type: 'nodebuffer' }))

    await assert.rejects(
      () =>
        new WebAgentBridgeResourcePackager({
          packageRoot: fixture.packageRoot,
          plugin: { id: 'web-agent-bridge', version: '0.8.0' },
          resourceInput: { kind: 'artifact', path: fixture.artifact },
        }).package(),
      /Invalid Extension archive entry/u
    )
  })
})

async function createFixture() {
  const root = await mkdtemp(join(tmpdir(), 'velaros-extension-package-'))
  temporaryDirectories.push(root)
  return {
    artifact: join(root, 'VelarOS-Extension-0.8.0.zip'),
    packageRoot: join(root, 'runtime'),
  }
}
