import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'

import { createServer } from 'vite'

import { createRendererPackageSnapshot } from '../../../scripts/dev/rendererPackageSnapshot.mjs'

test('lazy renderer modules keep loading a complete snapshot while a linked package rebuilds', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'renderer-snapshot-test-')))
  const desktop = join(root, 'desktop')
  const shared = join(root, 'shared')
  let snapshot
  let server
  try {
    await mkdir(join(desktop, 'node_modules/@velaros-ai'), { recursive: true })
    await mkdir(join(shared, 'dist'), { recursive: true })
    await mkdir(join(shared, 'modules/core/dist'), { recursive: true })
    await writeFile(
      join(desktop, 'package.json'),
      JSON.stringify({ dependencies: { '@velaros-ai/fixture': 'link:../shared' } })
    )
    await writeFile(
      join(shared, 'package.json'),
      JSON.stringify({
        name: '@velaros-ai/fixture',
        type: 'module',
        exports: {
          '.': { import: './dist/index.js' },
          './lazy': { import: './dist/lazy.js' },
          './utils/*': { import: './dist/*.js' },
          './core': { import: './modules/core/dist/index.js' },
        },
      })
    )
    await writeFile(join(shared, 'dist/index.js'), 'export const version = 1')
    await writeFile(join(shared, 'dist/lazy.js'), 'export const settings = "complete"')
    await writeFile(join(shared, 'modules/core/dist/index.js'), 'export const core = "bundled"')
    await symlink(shared, join(desktop, 'node_modules/@velaros-ai/fixture'))
    snapshot = await createRendererPackageSnapshot(desktop)
    server = await createServer({
      configFile: false,
      cacheDir: join(root, 'test-vite-cache'),
      root: desktop,
      resolve: { alias: snapshot.aliases },
      optimizeDeps: { noDiscovery: true },
      server: { fs: { allow: [root] } },
    })
    await server.listen(0, '127.0.0.1')
    const resolved = await server.pluginContainer.resolveId('@velaros-ai/fixture/lazy')
    const core = await server.pluginContainer.resolveId('@velaros-ai/fixture/core')
    assert.match(await readFile(core.id, 'utf8'), /bundled/)
    assert.ok(resolve(resolved.id).startsWith(snapshot.directory))
    assert.equal(
      (await server.pluginContainer.resolveId('@velaros-ai/fixture/utils/lazy')).id,
      resolved.id
    )
    await rm(join(shared, 'dist'), { recursive: true })
    const lazy = await server.transformRequest(`/@fs/${resolved.id}`)
    assert.match(lazy.code, /settings = "complete"/)
    await mkdir(join(shared, 'dist'))
    await writeFile(join(shared, 'dist/lazy.js'), 'export const settings = "rebuilding"')
    assert.match(await readFile(resolved.id, 'utf8'), /complete/)
  } finally {
    await server?.close()
    await snapshot?.dispose()
    await rm(root, { recursive: true, force: true })
  }
})
