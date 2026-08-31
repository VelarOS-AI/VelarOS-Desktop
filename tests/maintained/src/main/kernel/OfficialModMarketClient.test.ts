import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'

import type { SystemModArchiveScanReport } from '@velaros/ipc'

import { OfficialModMarketClient } from '../../../../../src/main/kernel/OfficialModMarketClient'

function buildScanReport(): SystemModArchiveScanReport {
  return {
    scanId: 'scan-1',
    digest: 'digest',
    fileName: 'velaros.office-1.1.0.velarmod',
    archiveBytes: 7,
    expandedBytes: 7,
    fileCount: 1,
    mod: {
      id: 'velaros.office',
      version: '1.1.0',
      displayName: 'Office',
      description: '',
      publisher: 'VelarOS',
    },
    trust: { kind: 'marketplace-signed', label: 'official', signatureKeyId: 'key-1' },
    permissions: [],
    contributions: {},
    findings: [],
    installable: true,
  }
}

void describe('OfficialModMarketClient', () => {
  void test('lists updates and downloads only the hash-bound signed official archive', async () => {
    const cacheRoot = await mkdtemp(join(tmpdir(), 'velaros-official-mod-market-'))
    const archive = Buffer.from('archive')
    const manifest = Buffer.from(
      JSON.stringify({
        schemaVersion: 1,
        mods: [
          {
            id: 'velaros.office',
            name: 'Office',
            description: 'Office tools',
            version: '1.1.0',
            file: 'velaros.office-1.1.0.velarmod',
            sha256: createHash('sha256').update(archive).digest('hex'),
          },
        ],
      })
    )
    let scannedPath = ''
    const client = new OfficialModMarketClient({
      cacheRoot: () => cacheRoot,
      marketBase: () => 'https://market.invalid/',
      marketModIds: new Set(['velaros.office']),
      now: () => 42,
      fetchImpl: async (input) => {
        const url = String(input)
        return new Response(url.endsWith('mods-manifest.json') ? manifest : archive)
      },
      installer: {
        listPacks: async () => ({ packs: [{ id: 'velaros.office', version: '1.0.0' }] }),
        scanArchive: async (path) => {
          scannedPath = path
          return buildScanReport()
        },
      },
    })

    const catalog = await client.listCatalog()
    assert.equal(catalog.generatedAt, 42)
    assert.equal(catalog.entries[0]?.installState, 'update-available')
    assert.equal((await client.downloadAndScan('velaros.office')).trust.kind, 'marketplace-signed')
    assert.deepEqual(await readFile(scannedPath), archive)
    await rm(cacheRoot, { recursive: true, force: true })
  })

  void test('fails closed when an official entry points outside the market archive namespace', async () => {
    const client = new OfficialModMarketClient({
      cacheRoot: () => '/tmp/unused-official-mod-market',
      marketBase: () => 'https://market.invalid/',
      marketModIds: new Set(['velaros.office']),
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            mods: [
              {
                id: 'velaros.office',
                name: 'Office',
                version: '1.1.0',
                file: '../office.velarmod',
                sha256: '0'.repeat(64),
              },
            ],
          })
        ),
      installer: {
        listPacks: async () => ({ packs: [] }),
        scanArchive: async () => buildScanReport(),
      },
    })

    assert.equal((await client.listCatalog()).available, false)
    await assert.rejects(client.downloadAndScan('velaros.office'), /缺少官方条目/u)
  })
})
