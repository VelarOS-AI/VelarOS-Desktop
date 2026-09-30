import assert from 'node:assert/strict'
import { mkdtemp, rm, stat, truncate, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { AttachmentService } from '@main/application/services/AttachmentService'

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'velaros-attachment-'))
  const service = new AttachmentService()
  return {
    root,
    service,
    close: async () => {
      await service.close()
      await rm(root, { recursive: true, force: true })
    },
  }
}

void test('binary attachment restoration preserves bytes and reports actual file metadata', async () => {
  const f = await fixture()
  try {
    const path = join(f.root, 'data.bin')
    const data = new Uint8Array([0, 255, 1, 0, 128])
    await writeFile(path, data)
    const before = await stat(path)
    const result = await f.service.read({
      sessionId: 'member',
      path,
      expectedSize: data.length,
      expectedLastModified: before.mtimeMs,
      name: ' file.bin ',
      mediaType: ' custom/type ',
    })
    assert.deepEqual(result.data, data)
    assert.equal(result.size, data.length)
    assert.equal(result.lastModified, before.mtimeMs)
    assert.equal(result.name, 'file.bin')
    assert.equal(result.mediaType, 'custom/type')
  } finally {
    await f.close()
  }
})

void test('missing paths, directories, oversized files and mismatched versions fail before restoration', async () => {
  const f = await fixture()
  try {
    const read = (path: string, extra = {}) =>
      f.service.read({ sessionId: 'member', path, ...extra })
    await assert.rejects(read('  '), /不能为空/u)
    await assert.rejects(read(join(f.root, 'missing')), /找不到/u)
    await assert.rejects(read(f.root), /普通文件/u)
    const path = join(f.root, 'small')
    await writeFile(path, 'abc')
    const info = await stat(path)
    await assert.rejects(read(path, { expectedSize: 2 }), /修改/u)
    await assert.rejects(read(path, { expectedLastModified: info.mtimeMs - 2000 }), /修改/u)
    await truncate(path, 100 * 1024 * 1024 + 1)
    await assert.rejects(read(path), /上限/u)
  } finally {
    await f.close()
  }
})

void test('close seals admission, shares its receipt and waits for accepted reads', async () => {
  const f = await fixture()
  try {
    const path = join(f.root, 'note')
    await writeFile(path, 'old')
    const reading = f.service.read({ sessionId: 'a', path })
    const closing = f.service.close()
    assert.equal(f.service.close(), closing)
    await assert.rejects(f.service.read({ sessionId: 'a', path }), /关闭/u)
    await closing
    assert.deepEqual((await reading).data, new Uint8Array(Buffer.from('old')))
  } finally {
    await f.close()
  }
})
