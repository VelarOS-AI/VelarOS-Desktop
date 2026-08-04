import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'

import {
  isLinkedPackageDistPath,
  linkedPackageDistFingerprint,
  linkedPackageExportsReady,
  listLinkedVelarosPackageRoots,
} from '../../../../scripts/build/linkedWorkspacePackages.mjs'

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
