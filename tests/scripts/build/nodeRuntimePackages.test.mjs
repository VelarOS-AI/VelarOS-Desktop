import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'

import {
  assertNodeRuntimePackages,
  prepareNodeRuntimePackages,
} from '../../../scripts/build/nodeRuntimePackages.mjs'
import { assertSafeFileTree } from '../../../scripts/build/releaseSecurity.mjs'

test('standalone default npm resources run without workspace dependencies and reject changed resources', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'velaros-node-packages-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const directory = join(root, 'node-runtime')
  await prepareNodeRuntimePackages(resolve(import.meta.dirname, '../../..'), directory)
  assert((await assertNodeRuntimePackages(directory, process.execPath)) > 0)
  await assertSafeFileTree(directory, 'default npm resources', {
    declarationRoot: join(directory, 'node_modules'),
  })
  assert.match(await readFile(join(directory, 'node_modules/execa/readme.md'), 'utf8'), /execa/iu)
  assert.match(await readFile(join(directory, 'node_modules/execa/index.d.ts'), 'utf8'), /execa/u)
  for (const name of ['ts-morph', 'prettier']) {
    const root = join(directory, 'node_modules', name)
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
