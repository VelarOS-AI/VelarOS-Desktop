import assert from 'node:assert/strict'
import {
  chmod,
  link,
  lstat,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  symlink,
  truncate,
  writeFile,
} from 'node:fs/promises'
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

void test('saving atomically replaces UTF-8 bytes and preserves permissions and empty content', async () => {
  const f = await fixture()
  try {
    const path = join(f.root, 'note')
    await writeFile(path, 'original')
    await chmod(path, 0o640)
    const saved = await f.service.write({
      sessionId: 'member',
      path,
      content: '中文🙂',
      expectedSize: 8,
    })
    assert.equal(await readFile(path, 'utf8'), '中文🙂')
    assert.equal(saved.size, Buffer.byteLength('中文🙂'))
    assert.equal((await stat(path)).mode & 0o777, 0o640)
    await f.service.write({
      sessionId: 'member',
      path,
      content: '',
      expectedSize: saved.size,
      expectedLastModified: saved.lastModified,
    })
    assert.equal((await stat(path)).size, 0)
    assert.deepEqual(await readdir(f.root), ['note'])
  } finally {
    await f.close()
  }
})

void test('stale metadata and multiple hard links leave the original file unchanged', async () => {
  const f = await fixture()
  try {
    const path = join(f.root, 'note')
    await writeFile(path, 'original')
    await assert.rejects(
      f.service.write({ sessionId: 'member', path, content: 'replacement', expectedSize: 1 }),
      /修改/u
    )
    assert.equal(await readFile(path, 'utf8'), 'original')
    await link(path, join(f.root, 'alias'))
    await assert.rejects(
      f.service.write({ sessionId: 'member', path, content: 'replacement' }),
      /普通文件/u
    )
    assert.equal(await readFile(path, 'utf8'), 'original')
    assert.equal(await readFile(join(f.root, 'alias'), 'utf8'), 'original')
    assert.deepEqual((await readdir(f.root)).sort(), ['alias', 'note'])
  } finally {
    await f.close()
  }
})

void test('concurrent saves through a symlink share the target queue and recheck queued metadata', async () => {
  const f = await fixture()
  try {
    const path = join(f.root, 'note')
    const alias = join(f.root, 'alias')
    await writeFile(path, 'old')
    await symlink(path, alias)
    const results = await Promise.allSettled([
      f.service.write({ sessionId: 'a', path, content: 'first-content', expectedSize: 3 }),
      f.service.write({ sessionId: 'b', path: alias, content: 'second-content', expectedSize: 3 }),
    ])
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1)
    assert.equal(results.filter((r) => r.status === 'rejected').length, 1)
    assert.equal(
      await readFile(path, 'utf8'),
      results[0].status === 'fulfilled' ? 'first-content' : 'second-content'
    )
    assert.equal((await lstat(alias)).isSymbolicLink(), true)
  } finally {
    await f.close()
  }
})

void test('a failed queued save releases the next request and does not create a missing target', async () => {
  const f = await fixture()
  try {
    const path = join(f.root, 'note')
    await writeFile(path, 'old')
    const results = await Promise.allSettled([
      f.service.write({ sessionId: 'a', path, content: 'bad', expectedSize: 100 }),
      f.service.write({ sessionId: 'a', path, content: 'good' }),
    ])
    assert.equal(results[0].status, 'rejected')
    assert.equal(results[1].status, 'fulfilled')
    assert.equal(await readFile(path, 'utf8'), 'good')
    const missing = join(f.root, 'missing')
    await assert.rejects(
      f.service.write({ sessionId: 'a', path: missing, content: 'no' }),
      /找不到/u
    )
    assert.deepEqual(await readdir(f.root), ['note'])
  } finally {
    await f.close()
  }
})

void test('close seals admission, shares its receipt and waits for accepted reads and writes', async () => {
  const f = await fixture()
  try {
    const path = join(f.root, 'note')
    await writeFile(path, 'old')
    const reading = f.service.read({ sessionId: 'a', path })
    const other = join(f.root, 'other')
    await writeFile(other, 'old')
    const writing = f.service.write({ sessionId: 'a', path: other, content: 'complete' })
    const closing = f.service.close()
    assert.equal(f.service.close(), closing)
    await assert.rejects(f.service.read({ sessionId: 'a', path }), /关闭/u)
    await assert.rejects(f.service.write({ sessionId: 'a', path, content: 'late' }), /关闭/u)
    await closing
    await reading
    await writing
    assert.equal(await readFile(other, 'utf8'), 'complete')
  } finally {
    await f.close()
  }
})
