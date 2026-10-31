import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'

import { installedPackage } from '../../../scripts/build/externalEsmArchive.mjs'
import {
  assertNodeRuntimePackages,
  prepareNodeRuntimePackages,
} from '../../../scripts/build/nodeRuntimePackages.mjs'
import { assertSafeFileTree } from '../../../scripts/build/releaseSecurity.mjs'

test('resource dependency lookup preserves npm packages sharing a Node built-in name', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'velaros-builtin-package-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const directory = join(root, 'node_modules/string_decoder')
  await mkdir(directory, { recursive: true })
  await writeFile(
    join(directory, 'package.json'),
    JSON.stringify({ name: 'string_decoder', version: '1.3.0' })
  )
  assert.equal(installedPackage('string_decoder', root).manifest.version, '1.3.0')
  assert.throws(() => installedPackage('velaros-missing-package-probe', root), /未安装/)
})

test('standalone default npm resources run without workspace dependencies and reject changed resources', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'velaros-node-packages-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const directory = join(root, 'node-runtime')
  await prepareNodeRuntimePackages(resolve(import.meta.dirname, '../../..'), directory)
  const inventory = JSON.parse(await readFile(join(directory, 'manifest.json'), 'utf8'))
  assert(!Object.keys(inventory.files).some((path) => path.split('/').includes('.gitkeep')))
  assert((await assertNodeRuntimePackages(directory, process.execPath)) > 0)
  await assertSafeFileTree(directory, 'default npm resources', {
    declarationRoot: directory,
  })
  assert.match(await readFile(join(directory, 'node_modules/execa/readme.md'), 'utf8'), /execa/iu)
  assert.match(await readFile(join(directory, 'node_modules/execa/index.d.ts'), 'utf8'), /execa/u)
  for (const name of ['ts-morph', 'prettier']) {
    const root = join(directory, 'skills', 'jsts', 'node_modules', name)
    const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
    const declaration = manifest.exports?.['.']?.types ?? manifest.types ?? manifest.typings
    assert((await readFile(join(root, declaration), 'utf8')).trim())
    assert((await readFile(join(root, 'README.md'), 'utf8')).trim())
  }
  await writeFile(join(directory, 'extra.js'), 'export default 1')
  await assert.rejects(
    assertNodeRuntimePackages(directory, process.execPath),
    /文件缺失、增加或被改动/u
  )
})
