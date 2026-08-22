import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'

import { resolveDesktopBuildTimeModComposition } from '../../../../src/devtools/vite/desktopBuildTimeModComposition'

describe('Desktop build-time Mod composition config', () => {
  test('resolves a trusted external composition without naming its domain in Desktop', async () => {
    const root = await mkdtemp(join(tmpdir(), 'velaros-mod-composition-'))
    try {
      const sourceRoot = join(root, 'workspace')
      const appRoot = join(sourceRoot, 'apps', 'composition')
      await mkdir(join(appRoot, 'src'), { recursive: true })
      await writeFile(join(appRoot, 'src', 'main.ts'), 'export const main = true\n')
      await writeFile(join(appRoot, 'src', 'renderer.tsx'), 'export const renderer = true\n')
      const configPath = join(appRoot, 'velaros.desktop-composition.json')
      await writeFile(
        configPath,
        JSON.stringify({
          schemaVersion: 1,
          main: 'src/main.ts',
          renderer: 'src/renderer.tsx',
          sourceRoots: ['../..'],
        })
      )

      const config = resolveDesktopBuildTimeModComposition(configPath)

      assert.equal(config?.mainEntryPath, join(appRoot, 'src', 'main.ts'))
      assert.equal(config?.rendererEntryPath, join(appRoot, 'src', 'renderer.tsx'))
      assert.ok(config?.sourceRoots.includes(sourceRoot))
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test('fails closed when an entry leaves the declared source roots', async () => {
    const root = await mkdtemp(join(tmpdir(), 'velaros-mod-composition-escape-'))
    try {
      const appRoot = join(root, 'composition')
      await mkdir(appRoot, { recursive: true })
      await writeFile(join(root, 'outside.ts'), 'export const outside = true\n')
      await writeFile(join(appRoot, 'renderer.tsx'), 'export const renderer = true\n')
      const configPath = join(appRoot, 'velaros.desktop-composition.json')
      await writeFile(
        configPath,
        JSON.stringify({
          schemaVersion: 1,
          main: '../outside.ts',
          renderer: 'renderer.tsx',
        })
      )

      assert.throws(
        () => resolveDesktopBuildTimeModComposition(configPath),
        /main 入口越出 sourceRoots/
      )
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})
