import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { c as archive } from 'tar'

import { withPreviousMacRuntimePackages } from '../../../scripts/publishing/previousMacRuntimePackages.mjs'

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'velaros-runtime-origin-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const notes = join(root, 'notes.json')
  await writeFile(
    notes,
    JSON.stringify({ releases: ['0.3.52', '0.3.51', '0.3.50'].map((version) => ({ version })) })
  )
  const zip = Buffer.from('verified prior media')
  const tag = 'desktop-v0.3.50'
  const asset = { name: 'VelarOS-Lite-0.3.50-arm64-mac.zip' }
  const receipt = { name: `candidate-${tag}-canary.json` }
  const manifest = { name: `catalog-${tag}-canary.json` }
  const completion = { channel: 'canary' }
  const catalog = {
    artifacts: [
      {
        fileName: asset.name,
        signatureStatus: 'notarized',
        sha256: createHash('sha256').update(zip).digest('hex'),
      },
    ],
  }
  const client = {
    async getReleaseByTag(value) {
      assert.equal(value, tag)
      return { id: 50, draft: true, prerelease: true }
    },
    async listReleaseAssets() {
      return [asset, manifest, receipt]
    },
    async readJsonAsset(input) {
      return input === receipt ? completion : catalog
    },
    async downloadAssetBytes(input) {
      assert.equal(input, asset)
      return zip
    },
  }
  const probe = {
    async assertCompleteCandidate(input) {
      assert.equal(input.tag, tag)
      assert.equal(input.completion, completion)
      assert.equal(input.catalog, catalog)
      assert.equal(input.paired, true)
      return true
    },
  }
  return {
    root,
    notes,
    zip,
    input: { version: '0.3.51', channel: 'canary', client, probe },
  }
}

test('build receives only the runtime package directory from earlier verified, notarized Lite media', async (t) => {
  const { root, notes, zip, input } = await fixture(t)
  const app = join(root, 'Previous.app')
  const resources = join(app, 'Contents/Resources')
  const archiveSource = join(root, 'seed')
  await mkdir(resources, { recursive: true })
  await mkdir(join(archiveSource, 'node-runtime'), { recursive: true })
  await writeFile(join(archiveSource, 'node-runtime', 'manifest.json'), 'signed packages')
  await writeFile(join(archiveSource, 'node'), 'standalone Node is outside package directory')
  await archive({ cwd: archiveSource, file: join(resources, 'runtime-seed.tar.gz'), gzip: true }, [
    'node-runtime',
    'node',
  ])
  let staging
  const result = await withPreviousMacRuntimePackages(
    input,
    async (directory) => {
      staging = directory
      assert.equal(await readFile(join(directory, 'manifest.json'), 'utf8'), 'signed packages')
      await assert.rejects(readFile(join(directory, '..', 'node')), { code: 'ENOENT' })
      return 'built'
    },
    {
      notes,
      async verifyZip(file, _, onVerifiedApplication) {
        assert.deepEqual(await readFile(file), zip)
        await onVerifiedApplication(app)
      },
    }
  )
  assert.equal(result, 'built')
  await assert.rejects(readFile(join(staging, 'manifest.json')), { code: 'ENOENT' })
})

test('a changed upload is rejected before a prior app is opened or used for a build', async (t) => {
  const { notes, input } = await fixture(t)
  input.client.downloadAssetBytes = async () => Buffer.from('changed media')
  await assert.rejects(
    withPreviousMacRuntimePackages(input, () => assert.fail('unexpected build'), {
      notes,
      verifyZip: () => assert.fail('unexpected inspection'),
    }),
    { code: 'ERR_ASSERTION' }
  )
})
