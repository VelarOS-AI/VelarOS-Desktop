import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'

import { CoreUpdateBlockSize, readCoreUpdateReuse } from '@velaros-ai/host-runtime/CoreUpdateReuse'
import { UpdateDownloadCache } from '@velaros-ai/host-runtime/UpdateDownloadCache'
import { coreRelease } from './fixtures/coreRelease'

const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')
const blocks = [
  Buffer.alloc(CoreUpdateBlockSize, 0x31),
  Buffer.alloc(CoreUpdateBlockSize, 0x32),
  Buffer.alloc(19, 0x33),
]
const local = Buffer.concat(blocks)
const complete = Buffer.concat([Buffer.from('head'), local, Buffer.from('changed')])
const entry = {
  path: 'Contents/Frameworks/Electron Framework.framework/Versions/A/Electron Framework',
  start: 4,
  size: local.length,
  sourceSize: local.length,
  method: 0 as const,
  blocks: blocks.map(hash),
}

void test('reuse entries must describe bounded, ordered byte ranges and safe installed paths', () => {
  const read = (entries: unknown[]) => readCoreUpdateReuse({ version: 2, entries }, complete.length)
  assert.deepEqual(read([entry]), [entry])
  assert.deepEqual(read([{ ...entry, path: 'Contents/Frameworks/../other' }]), [])
  assert.deepEqual(read([{ ...entry, start: complete.length }]), [])
  assert.deepEqual(read([entry, { ...entry, start: 3 }]), [])
  assert.deepEqual(read([{ ...entry, sourceSize: 99 }]), [])
  assert.deepEqual(read([{ ...entry, blocks: [hash(local)] }]), [])
  assert.deepEqual(read([{ ...entry, blocks: [...entry.blocks, hash(local)] }]), [])
})

for (const scenario of [
  'reuse',
  'partial-change',
  'missing-range',
  'wrong-bytes',
  'changed-local',
] as const) {
  void test(`core assembly: ${scenario}`, async (t) => {
    const folder = await mkdtemp(join(tmpdir(), 'velaros-core-assemble-'))
    t.after(() => rm(folder, { recursive: true, force: true }))
    const app = join(folder, 'VelarOS.app')
    const installed = join(app, entry.path)
    await mkdir(dirname(installed), { recursive: true })
    const base = Buffer.from(local)
    if (scenario === 'changed-local') base.fill(0)
    if (scenario === 'partial-change') base[CoreUpdateBlockSize] = 0
    const differingLength =
      scenario === 'partial-change' ? Buffer.concat([base, Buffer.from('old signature')]) : base
    await writeFile(installed, differingLength)

    const { coreName, artifacts } = coreRelease('darwin', 'lite')
    const artifact = {
      ...artifacts.find((item) => item.fileName === coreName)!,
      sizeBytes: complete.length,
      sha256: hash(complete),
    }
    const cache = new UpdateDownloadCache(join(folder, 'cache'), {
      version: '1.0.0',
      pendingDirectory: join(folder, 'pending'),
      reusableApp: app,
    })
    const requests: Array<string | null> = []
    const downloaded = await cache.download(
      artifact,
      async (init) => {
        const range = new Headers(init.headers).get('range')
        requests.push(range)
        if (!range || scenario === 'missing-range') return new Response(new Uint8Array(complete))
        const match = /^bytes=(\d+)-(\d+)$/u.exec(range)!
        const start = Number(match[1])
        const end = Number(match[2])
        const bytes = complete.subarray(start, end + 1)
        return new Response(
          scenario === 'wrong-bytes' ? new Uint8Array(bytes.length) : new Uint8Array(bytes),
          {
            status: 206,
            headers: { 'Content-Range': `bytes ${start}-${end}/${complete.length}` },
          }
        )
      },
      new AbortController().signal,
      () => {},
      [entry]
    )
    assert.deepEqual(await readFile(downloaded), complete)
    const ranged = ['bytes=0-3', `bytes=${4 + local.length}-${complete.length - 1}`]
    assert.deepEqual(
      requests,
      {
        reuse: ranged,
        'partial-change': [
          ranged[0],
          `bytes=${4 + CoreUpdateBlockSize}-${3 + 2 * CoreUpdateBlockSize}`,
          ranged[1],
        ],
        'missing-range': [ranged[0], null],
        'wrong-bytes': [...ranged, null],
        'changed-local': [null],
      }[scenario]
    )
  })
}
