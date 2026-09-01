// 用途：验证网页 Agent 扩展只接受显式输入，并能从正式 zip 制品生成按需插件。
import assert from 'node:assert/strict'
import { afterEach, describe, it } from 'node:test'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import JSZip from 'jszip'

import { ChatGptPluginInput } from '../../../../scripts/build/chatGptPluginInput.mjs'
import {
  ChatGptPlugin,
  ChatGptPluginPackager,
} from '../../../../scripts/build/chatGptPluginPackager.mjs'
import {
  ReleaseFileName,
  ReleaseSha256,
  resolveChatGptPluginReleaseArtifact,
} from '../../../../scripts/build/chatGptPluginReleaseArtifact.mjs'

const temporaryDirectories = []

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { force: true, recursive: true }))
  )
})

describe('ChatGptPluginInput', () => {
  it('keeps local source integration disabled unless explicitly configured', () => {
    const input = new ChatGptPluginInput({ environment: {}, repositoryRoot: '/desktop' })

    assert.equal(input.hotReloadRequested(), false)
    assert.throws(() => input.requireResourceInput(), /VELAROS_CHATGPT_PLUGIN_ARTIFACT/u)
  })

  it('resolves an explicit source relative to the Desktop repository', () => {
    const input = new ChatGptPluginInput({
      environment: { VELAROS_CHATGPT_PLUGIN_SOURCE: 'integration/extension' },
      repositoryRoot: '/desktop',
    })

    assert.equal(input.hotReloadRequested(), true)
    assert.equal(input.requireHotReloadSource(), '/desktop/integration/extension')
  })
})

describe('ChatGptPluginPackager', () => {
  it('materializes a released zip as a plugin without a Mod manifest', async () => {
    const fixture = await createFixture()
    const archive = new JSZip()
    archive.file(
      'manifest.json',
      JSON.stringify({ manifest_version: 3, version: ChatGptPlugin.version })
    )
    archive.file('background.js', 'export const ready = true\n')
    await writeFile(fixture.artifact, await archive.generateAsync({ type: 'nodebuffer' }))

    await new ChatGptPluginPackager({
      packageRoot: fixture.packageRoot,
      resourceInput: { kind: 'artifact', path: fixture.artifact },
    }).package()

    await assert.rejects(() => readFile(join(fixture.packageRoot, 'velaros.mod.json'), 'utf8'))
    assert.equal(
      await readFile(join(fixture.packageRoot, 'extension/background.js'), 'utf8'),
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
        new ChatGptPluginPackager({
          packageRoot: fixture.packageRoot,
          resourceInput: { kind: 'artifact', path: fixture.artifact },
        }).package(),
      /Invalid Extension archive entry/u
    )
  })
})

describe('ChatGptPluginReleaseArtifact', () => {
  it('reads the official GitHub Release asset through the API and verifies its digest', async () => {
    const fixture = await createFixture()
    const bytes = Buffer.from('verified-extension-artifact')
    const requests = []

    await assert.rejects(
      () =>
        resolveChatGptPluginReleaseArtifact({
          repositoryRoot: fixture.root,
          token: 'test-token',
          fetchImpl: async (input, init) => {
            requests.push({ input: String(input), init })
            if (requests.length === 1) {
              return Response.json({
                assets: [{ name: ReleaseFileName, url: 'https://api.github.test/assets/1' }],
              })
            }
            return new Response(bytes)
          },
        }),
      new RegExp(`SHA-256 不匹配：(?!${ReleaseSha256})`, 'u')
    )
    assert.equal(requests.length, 2)
    assert.equal(requests[0].init.headers.Authorization, 'Bearer test-token')
    assert.equal(requests[1].init.headers.Accept, 'application/octet-stream')
  })
})

async function createFixture() {
  const root = await mkdtemp(join(tmpdir(), 'velaros-chatgpt-plugin-'))
  temporaryDirectories.push(root)
  return {
    root,
    artifact: join(root, `VelarOS-Extension-${ChatGptPlugin.version}.zip`),
    packageRoot: join(root, ChatGptPlugin.id),
  }
}
