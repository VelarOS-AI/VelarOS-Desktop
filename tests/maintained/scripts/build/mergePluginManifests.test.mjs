// 用途：验证多平台插件 manifest 和归档可以安全汇总为一个发布目录。
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, test } from 'node:test'

import { mergePluginManifests } from '../../../../scripts/build/mergePluginManifests.mjs'

const cleanupRoots = []

afterEach(async () => {
  await Promise.all(cleanupRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

async function writePlatformArtifact(root, platformKey, content) {
  const directory = join(root, platformKey)
  await mkdir(directory, { recursive: true })
  const file = `codegraph-${platformKey}-1.0.0.tar.gz`
  const artifactPath = join(directory, file)
  await writeFile(artifactPath, content)
  const sha256 = createHash('sha256').update(content).digest('hex')
  await writeFile(
    join(directory, 'manifest.json'),
    JSON.stringify({
      plugins: {
        codegraph: {
          version: '1.0.0',
          platforms: { [platformKey]: { file, sha256, size: Buffer.byteLength(content) } },
        },
      },
    })
  )
}

describe('plugin manifest merge', () => {
  test('merges independently built platform artifacts into one manifest', async () => {
    const root = await mkdtemp(join(tmpdir(), 'velaros-plugin-merge-'))
    cleanupRoots.push(root)
    const inputRoot = join(root, 'input')
    const outputRoot = join(root, 'output')
    await writePlatformArtifact(inputRoot, 'darwin-arm64', 'darwin')
    await writePlatformArtifact(inputRoot, 'win32-x64', 'windows')
    await writePlatformArtifact(inputRoot, 'linux-x64', 'linux')

    const result = await mergePluginManifests(inputRoot, outputRoot)
    const manifest = JSON.parse(await readFile(result.manifestPath, 'utf8'))

    assert.deepEqual(Object.keys(manifest.plugins.codegraph.platforms).sort(), [
      'darwin-arm64',
      'linux-x64',
      'win32-x64',
    ])
    assert.equal(result.sourceCount, 3)
  })
})
