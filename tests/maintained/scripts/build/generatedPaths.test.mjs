import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'

import { GeneratedDirectories, resolveGeneratedPath } from '../../../../scripts/generatedPaths.mjs'

const repoRoot = resolve(import.meta.dirname, '../../../..')

test('keeps every repository-generated directory under three root groups', () => {
  assert.deepEqual(GeneratedDirectories, {
    localData: '.velaros/data',
    workspaceState: '.velaros/workspace',
    electron: 'build/electron',
    buildCache: 'build/cache',
    sidecar: 'build/sidecar-host',
    plugins: 'artifacts/plugins',
    releaseMetadata: 'artifacts/release-metadata',
    skills: 'artifacts/skills',
    mods: 'artifacts/mods',
    desktopRelease: 'artifacts/desktop',
    releaseCandidates: 'artifacts/candidates',
  })

  assert.deepEqual(
    new Set(Object.values(GeneratedDirectories).map((path) => path.split('/')[0])),
    new Set(['.velaros', 'build', 'artifacts'])
  )
  assert.equal(
    resolveGeneratedPath(repoRoot, 'electron', 'main', 'index.js'),
    resolve(repoRoot, 'build/electron/main/index.js')
  )
})

test('wires Electron build and packaging to the consolidated directories', async () => {
  const [manifestSource, builderConfig, ignoreSource] = await Promise.all([
    readFile(resolve(repoRoot, 'package.json'), 'utf8'),
    readFile(resolve(repoRoot, 'electron-builder.yml'), 'utf8'),
    readFile(resolve(repoRoot, '.gitignore'), 'utf8'),
  ])
  const manifest = JSON.parse(manifestSource)

  assert.equal(manifest.main, './build/electron/main/index.js')
  assert.match(builderConfig, /^\s*output: artifacts\/desktop$/mu)
  assert.match(builderConfig, /^\s*- from: build\/electron$/mu)
  for (const root of ['.velaros', 'build', 'artifacts']) {
    assert.match(ignoreSource, new RegExp(`^/${root.replace('.', '\\.')}/$`, 'mu'))
  }
})
