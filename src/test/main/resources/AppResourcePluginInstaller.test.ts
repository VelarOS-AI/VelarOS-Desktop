/**
 * @test-meta
 * title: 资源插件下载安装器
 * summary: 主进程 · 资源插件：manifest 解析、下载校验解压、原子落盘与失败状态。
 * area: main
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import { test } from 'bun:test'
import * as tar from 'tar'

import { AppResourcePluginInstaller } from '../../../main/resources/AppResourcePluginInstaller'

const platformKey = `${process.platform}-${process.arch}`

async function withTempDir<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), 'vela-plugin-installer-'))
  try {
    return await fn(dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/** 在 dir 下构造一个模拟产物仓库：payload 打成 tar.gz + manifest.json。 */
async function createArtifactRepository(dir: string, options: { corruptChecksum?: boolean } = {}) {
  const packageName = `markitdown-${platformKey}`
  const payloadRoot = join(dir, 'payload')
  const packageDir = join(payloadRoot, packageName)
  await mkdir(join(packageDir, 'bin'), { recursive: true })
  await writeFile(join(packageDir, 'package.json'), JSON.stringify({ version: '9.9.9' }))
  await writeFile(join(packageDir, 'bin', 'markitdown'), '#!/bin/sh\n', { mode: 0o755 })

  const artifactFile = `markitdown-${platformKey}-9.9.9.tar.gz`
  const artifactPath = join(dir, artifactFile)
  await tar.c({ gzip: true, cwd: payloadRoot, file: artifactPath }, [packageName])

  const sha256 = options.corruptChecksum
    ? '0'.repeat(64)
    : createHash('sha256')
        .update(await readFile(artifactPath))
        .digest('hex')

  await writeFile(
    join(dir, 'manifest.json'),
    JSON.stringify({
      generatedAt: Date.now(),
      plugins: {
        markitdown: {
          version: '9.9.9',
          platforms: {
            [platformKey]: { file: artifactFile, sha256, size: (await readFile(artifactPath)).length },
          },
        },
      },
    })
  )

  return { packageName }
}

test('AppResourcePluginInstaller downloads, verifies and installs artifact atomically', async () => {
  await withTempDir(async (dir) => {
    const repoDir = join(dir, 'repo')
    const installRoot = join(dir, 'install')
    await mkdir(repoDir, { recursive: true })
    await mkdir(installRoot, { recursive: true })
    const { packageName } = await createArtifactRepository(repoDir)

    const installer = new AppResourcePluginInstaller({
      installRoot: () => installRoot,
      artifactBase: () => pathToFileURL(repoDir).href,
    })

    const phases: string[] = []
    installer.subscribe(() => {
      const state = installer.installState('markitdown')
      if (state) phases.push(state.phase)
    })

    await installer.install('markitdown')

    assert.equal(installer.installState('markitdown'), null, 'expected state cleared on success')
    assert.ok(phases.includes('downloading'))
    assert.ok(phases.includes('verifying'))
    assert.ok(phases.includes('extracting'))
    assert.ok(!phases.includes('failed'))

    const installedPackageJson = join(installRoot, 'markitdown', packageName, 'package.json')
    assert.ok(existsSync(installedPackageJson), 'expected package extracted to <root>/markitdown/<pkg>')
    assert.ok(!existsSync(join(installRoot, `.staging-markitdown`)), 'staging dir must be cleaned')
  })
})

test('AppResourcePluginInstaller rejects checksum mismatch and reports failed state', async () => {
  await withTempDir(async (dir) => {
    const repoDir = join(dir, 'repo')
    const installRoot = join(dir, 'install')
    await mkdir(repoDir, { recursive: true })
    await mkdir(installRoot, { recursive: true })
    await createArtifactRepository(repoDir, { corruptChecksum: true })

    const installer = new AppResourcePluginInstaller({
      installRoot: () => installRoot,
      artifactBase: () => pathToFileURL(repoDir).href,
    })

    await installer.install('markitdown')

    const state = installer.installState('markitdown')
    assert.equal(state?.phase, 'failed')
    assert.equal(state?.error, 'checksum-mismatch')
    assert.ok(!existsSync(join(installRoot, 'markitdown')), 'must not install corrupted artifact')
  })
})

test('AppResourcePluginInstaller reports failure when manifest is unavailable', async () => {
  await withTempDir(async (dir) => {
    const installRoot = join(dir, 'install')
    await mkdir(installRoot, { recursive: true })

    const installer = new AppResourcePluginInstaller({
      installRoot: () => installRoot,
      artifactBase: () => pathToFileURL(join(dir, 'missing-repo')).href,
    })

    await installer.install('markitdown')

    assert.equal(installer.installState('markitdown')?.phase, 'failed')
    assert.equal(installer.installState('markitdown')?.error, 'manifest-unavailable')
  })
})
