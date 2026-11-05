import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, symlink, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'

import {
  assertInstalledVelarosPackageVersions,
  installedVelarosPackageDistFingerprint,
  isLinkedPackageDistPath,
  linkedPackageDistFingerprint,
  linkedPackageExportsReady,
  listLinkedVelarosPackageRoots,
} from '../../../scripts/build/linkedWorkspacePackages.mjs'

test('development startup rejects stale installed Platform package versions', async () => {
  const root = await mkdtemp(join(tmpdir(), 'velaros-stale-installed-package-'))
  const desktopRoot = resolve(root, 'desktop')
  const packageRoot = resolve(desktopRoot, 'node_modules/@velaros-ai/ui')
  try {
    await mkdir(packageRoot, { recursive: true })
    await writeFile(
      resolve(desktopRoot, 'package.json'),
      JSON.stringify({ dependencies: { '@velaros-ai/ui': '^0.2.26' } })
    )
    await writeFile(
      resolve(packageRoot, 'package.json'),
      JSON.stringify({ name: '@velaros-ai/ui', version: '0.2.25' })
    )

    assert.throws(
      () => assertInstalledVelarosPackageVersions(desktopRoot),
      /声明 \^0\.2\.26，当前 0\.2\.25/
    )
    await writeFile(
      resolve(packageRoot, 'package.json'),
      JSON.stringify({ name: '@velaros-ai/ui', version: '0.2.26' })
    )
    assert.doesNotThrow(() => assertInstalledVelarosPackageVersions(desktopRoot))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('development startup leaves git-pinned packages to bun install', async () => {
  const root = await mkdtemp(join(tmpdir(), 'velaros-git-pinned-package-'))
  const desktopRoot = resolve(root, 'desktop')
  const packageRoot = resolve(desktopRoot, 'node_modules/@velaros-ai/example')
  try {
    await mkdir(packageRoot, { recursive: true })
    await writeFile(
      resolve(desktopRoot, 'package.json'),
      JSON.stringify({
        devDependencies: {
          '@velaros-ai/example': 'github:example/package#1111111111111111111111111111111111111111',
        },
      })
    )
    await writeFile(
      resolve(packageRoot, 'package.json'),
      JSON.stringify({ name: '@velaros-ai/example', version: '0.3.2' })
    )

    assert.doesNotThrow(() => assertInstalledVelarosPackageVersions(desktopRoot))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('development startup rejects stale Platform packages nested in a workspace', async () => {
  const root = await mkdtemp(join(tmpdir(), 'velaros-stale-workspace-package-'))
  const desktopRoot = resolve(root, 'desktop')
  const workspaceRoot = resolve(desktopRoot, 'packages/ipc')
  const rootPackage = resolve(desktopRoot, 'node_modules/@velaros-ai/model')
  const nestedPackage = resolve(workspaceRoot, 'node_modules/@velaros-ai/model')
  try {
    await mkdir(rootPackage, { recursive: true })
    await mkdir(nestedPackage, { recursive: true })
    await writeFile(
      resolve(desktopRoot, 'package.json'),
      JSON.stringify({ workspaces: ['packages/*'] })
    )
    await writeFile(
      resolve(workspaceRoot, 'package.json'),
      JSON.stringify({ dependencies: { '@velaros-ai/model': '^0.4.12' } })
    )
    await writeFile(
      resolve(rootPackage, 'package.json'),
      JSON.stringify({ name: '@velaros-ai/model', version: '0.4.12' })
    )
    await writeFile(
      resolve(nestedPackage, 'package.json'),
      JSON.stringify({ name: '@velaros-ai/model', version: '0.4.11' })
    )

    assert.throws(
      () => assertInstalledVelarosPackageVersions(desktopRoot),
      /packages[\\/]ipc \/ @velaros-ai\/model：声明 \^0\.4\.12，当前 0\.4\.11/
    )
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('linked workspace packages are watched outside node_modules and become ready atomically', async () => {
  const root = await mkdtemp(join(tmpdir(), 'velaros-linked-packages-'))
  const packageRoot = resolve(root, 'platform/browser')
  const logicalRoot = resolve(root, 'desktop/node_modules/@velaros-ai/browser')
  try {
    await mkdir(resolve(packageRoot, 'dist'), { recursive: true })
    await mkdir(resolve(logicalRoot, '..'), { recursive: true })
    await writeFile(
      resolve(root, 'desktop/package.json'),
      JSON.stringify({ dependencies: { '@velaros-ai/browser': '0.2.6' } })
    )
    await writeFile(
      resolve(packageRoot, 'package.json'),
      JSON.stringify({
        name: '@velaros-ai/browser',
        exports: {
          './core': {
            types: './dist/core/index.d.ts',
            import: './dist/core/index.js',
          },
        },
      })
    )
    await symlink(packageRoot, logicalRoot, 'dir')

    const [entry] = listLinkedVelarosPackageRoots(resolve(root, 'desktop'))
    assert.equal(entry.name, '@velaros-ai/browser')
    assert.equal(
      isLinkedPackageDistPath(resolve(entry.realRoot, 'dist/core/index.js'), [entry]),
      true
    )
    assert.equal(linkedPackageExportsReady(entry), false)

    await mkdir(resolve(packageRoot, 'dist/core'), { recursive: true })
    await writeFile(resolve(packageRoot, 'dist/core/index.js'), 'export {}\n')
    await writeFile(resolve(packageRoot, 'dist/core/index.d.ts'), 'export {}\n')
    assert.equal(linkedPackageExportsReady(entry), true)
    const completeFingerprint = linkedPackageDistFingerprint(entry)
    assert.match(completeFingerprint, /^[a-f0-9]{64}$/)

    await writeFile(resolve(packageRoot, 'dist/core/extra.js'), 'export const value = 1\n')
    assert.notEqual(linkedPackageDistFingerprint(entry), completeFingerprint)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('copied Platform package changes invalidate the renderer dependency fingerprint', async () => {
  const root = await mkdtemp(join(tmpdir(), 'velaros-installed-packages-'))
  const desktopRoot = resolve(root, 'desktop')
  const packageRoot = resolve(desktopRoot, 'node_modules/@velaros-ai/ui')
  try {
    await mkdir(resolve(packageRoot, 'dist'), { recursive: true })
    await writeFile(
      resolve(desktopRoot, 'package.json'),
      JSON.stringify({ dependencies: { '@velaros-ai/ui': '0.2.24' } })
    )
    await writeFile(
      resolve(packageRoot, 'package.json'),
      JSON.stringify({
        name: '@velaros-ai/ui',
        version: '0.2.24',
        exports: { '.': './dist/index.js' },
      })
    )
    await writeFile(resolve(packageRoot, 'dist/index.js'), 'export const version = 1\n')
    const unchangedTimestamp = new Date('2026-01-01T00:00:00.000Z')
    await utimes(resolve(packageRoot, 'dist/index.js'), unchangedTimestamp, unchangedTimestamp)

    const before = installedVelarosPackageDistFingerprint(desktopRoot)
    await writeFile(resolve(packageRoot, 'dist/index.js'), 'export const version = 2\n')
    await utimes(resolve(packageRoot, 'dist/index.js'), unchangedTimestamp, unchangedTimestamp)
    const after = installedVelarosPackageDistFingerprint(desktopRoot)

    assert.notEqual(after, before)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('development startup checks versions in fixed GitHub release archive URLs', async () => {
  const root = await mkdtemp(join(tmpdir(), 'velaros-release-url-'))
  const packageRoot = resolve(root, 'node_modules/@velaros-ai/velaros')
  try {
    await mkdir(packageRoot, { recursive: true })
    await writeFile(
      resolve(root, 'package.json'),
      JSON.stringify({
        dependencies: {
          '@velaros-ai/velaros':
            'https://github.com/VelarOS-AI/VelarOS-Platform/releases/download/v0.6.103/velaros-ai-velaros-0.6.30.tgz',
        },
      })
    )
    await writeFile(
      resolve(packageRoot, 'package.json'),
      JSON.stringify({ name: '@velaros-ai/velaros', version: '0.6.30' })
    )
    assert.doesNotThrow(() => assertInstalledVelarosPackageVersions(root))
    await writeFile(
      resolve(packageRoot, 'package.json'),
      JSON.stringify({ name: '@velaros-ai/velaros', version: '0.6.29' })
    )
    assert.throws(() => assertInstalledVelarosPackageVersions(root), /Platform 依赖没有同步/u)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
