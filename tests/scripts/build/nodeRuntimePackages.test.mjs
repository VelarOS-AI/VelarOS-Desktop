import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { NodeDefaultPackages } from '@velaros-ai/velaros/script'

import { installedPackage } from '../../../scripts/build/externalEsmArchive.mjs'
import { assertNodeRuntimePackages } from '../../../scripts/build/nodeRuntimePackages.mjs'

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

test('resource integrity rejects changed, missing and extra bytes before launching Node', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'velaros-node-integrity-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await writeFile(
    join(root, 'manifest.json'),
    JSON.stringify({
      packages: Object.fromEntries(NodeDefaultPackages.map((name) => [name, 'fixture'])),
      files: { 'artifact.js': createHash('sha256').update('original').digest('hex') },
    })
  )
  for (const corruption of ['changed', 'missing', 'extra']) {
    await writeFile(join(root, 'artifact.js'), corruption === 'changed' ? 'changed' : 'original')
    if (corruption === 'missing') await rm(join(root, 'artifact.js'))
    if (corruption === 'extra') await writeFile(join(root, 'extra.js'), 'unexpected')
    await assert.rejects(
      assertNodeRuntimePackages(root, join(root, 'must-not-launch')),
      /文件缺失、增加或被改动/u
    )
  }
})
