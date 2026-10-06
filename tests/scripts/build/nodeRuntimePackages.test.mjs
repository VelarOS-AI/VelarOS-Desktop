import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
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
  await assertSafeFileTree(directory, 'default npm resources')
  await writeFile(join(directory, 'extra.js'), 'export default 1')
  await assert.rejects(
    assertNodeRuntimePackages(directory, process.execPath),
    /文件缺失、增加或被改动/u
  )
})
