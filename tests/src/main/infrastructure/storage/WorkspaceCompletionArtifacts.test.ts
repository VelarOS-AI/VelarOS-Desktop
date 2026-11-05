import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  symlink,
  utimes,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { WorkspaceCompletionArtifacts } from '../../../../../src/main/infrastructure/storage/WorkspaceCompletionArtifacts'

async function fixture(t: { after(cleanup: () => Promise<void>): void }) {
  const root = await mkdtemp(join(tmpdir(), 'desktop-completion-artifacts-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await mkdir(join(root, 'workspace'))
  const workspace = join(root, 'workspace')
  return { root, workspace, source: new WorkspaceCompletionArtifacts(workspace) }
}
const signal = new AbortController().signal

void test('unresolved locators receive actual bounded directory entries without becoming proof', async (t) => {
  const f = await fixture(t)
  await mkdir(join(f.workspace, 'build'))
  await mkdir(join(f.workspace, 'lib'))
  await writeFile(join(f.workspace, 'build/generate-entry.js'), 'private build source')
  await writeFile(join(f.workspace, 'rollup.config.js'), 'private compatibility contract')
  await writeFile(join(f.workspace, 'lib/parse.js'), 'actual implementation')
  const result = await f.source.capture(
    ['file:build', 'file:build/index.js', 'file:lib/parse.js'],
    4096,
    signal
  )
  assert.equal(result.fingerprint.status, 'unknown')
  assert.equal(result.issues.length, 2)
  assert.deepEqual(result.materials, [
    { identity: 'file:lib/parse.js', text: 'actual implementation', metadata: undefined },
  ])
  assert.deepEqual(result.locations?.find((entry) => entry.directory === 'build')?.files, [
    'file:build/generate-entry.js',
  ])
  assert(result.locations?.some((entry) => entry.files.includes('file:rollup.config.js')))
  assert(!JSON.stringify(result.locations).includes('private'))
  const resolved = await f.source.capture(['file:build/generate-entry.js'], 4096, signal)
  assert.equal(resolved.fingerprint.status, 'versioned')
  assert.equal(resolved.locations, undefined)
})

void test('directory hints never follow outside paths or symlinked parents and entries', async (t) => {
  const f = await fixture(t)
  await mkdir(join(f.root, 'external'))
  await writeFile(join(f.root, 'external/private-name.txt'), 'outside')
  await symlink(join(f.root, 'external'), join(f.workspace, 'link'))
  const escaped = await f.source.capture(['file:../external/missing'], 4096, signal)
  assert.deepEqual(escaped.locations, [])
  const linked = await f.source.capture(['file:link/missing'], 4096, signal)
  assert(!JSON.stringify(linked.locations).includes('private-name'))
  assert(!JSON.stringify(linked.locations).includes('link'))
  assert.equal(linked.fingerprint.status, 'unknown')
})

void test('directory locator hints cap entries, directory count and bytes without recursive walking', async (t) => {
  const f = await fixture(t)
  await mkdir(join(f.workspace, 'many'))
  for (let index = 0; index < 90; index++)
    await writeFile(join(f.workspace, 'many', `${index}-${'a'.repeat(180)}.txt`), 'body')
  const large = await f.source.capture(['file:many'], 4096, signal)
  const hint = large.locations?.find((entry) => entry.directory === 'many')
  assert(hint?.truncated)
  assert(hint.files.length <= 64)
  assert(Buffer.byteLength(JSON.stringify(large.locations)) <= 16_384)
  for (let index = 0; index < 12; index++) await mkdir(join(f.workspace, `group-${index}`))
  const multi = await f.source.capture(
    Array.from({ length: 12 }, (_, index) => `file:group-${index}`),
    4096,
    signal
  )
  assert(multi.locations && multi.locations.length <= 8)
  assert(multi.locations.every((entry) => entry.files.length + entry.directories.length <= 64))
})

void test('on-demand reads bind a large Unicode source to the original complete authorization snapshot', async (t) => {
  const f = await fixture(t)
  const text = `${'\ufeff头🙂\n'.repeat(140_000)}specific test assertion\n`
  await writeFile(join(f.workspace, 'tests.txt'), text)
  await writeFile(join(f.workspace, 'source.txt'), 'code')
  const snapshot = await f.source.capture(['file:tests.txt', 'file:source.txt'], 4096, signal)
  assert(snapshot.materials[0]?.metadata)
  const result = await f.source.read('file:tests.txt', snapshot.fingerprint, 16_777_216, signal)
  assert.deepEqual(result.fingerprint, snapshot.fingerprint)
  assert.deepEqual(result.issues, [])
  assert.equal(result.materials[0]?.text, text)
  assert.equal(result.materials[0]?.metadata, undefined)
})

void test('on-demand reads reject stale generations, authorization changes and unlisted identities', async (t) => {
  const f = await fixture(t)
  const file = join(f.workspace, 'data.txt')
  await writeFile(file, 'original')
  const first = await f.source.capture(['file:data.txt'], 200, signal)
  await assert.rejects(
    f.source.read('file:../secret', first.fingerprint, 4096, signal),
    /授权|authorized/iu
  )
  const stamp = await stat(file)
  await writeFile(file, 'changed!')
  await writeFile(file, 'original')
  await utimes(file, stamp.atime, stamp.mtime)
  await assert.rejects(
    f.source.read('file:data.txt', first.fingerprint, 4096, signal),
    /变化|changed/iu
  )
  const second = await f.source.capture(['file:data.txt'], 200, signal)
  await chmod(file, 0o400)
  await assert.rejects(
    f.source.read('file:data.txt', second.fingerprint, 4096, signal),
    /变化|changed/iu
  )
})

void test('on-demand evidence remains bounded and cancelled reads never return content', async (t) => {
  const f = await fixture(t)
  await writeFile(join(f.workspace, 'large.txt'), 'body'.repeat(1000))
  const first = await f.source.capture(['file:large.txt'], 200, signal)
  const limited = await f.source.read('file:large.txt', first.fingerprint, 512, signal)
  assert(limited.issues.length > 0)
  assert(limited.materials.every((item) => item.metadata || !item.text.includes('body')))
  const cancel = new AbortController()
  cancel.abort(new Error('cancel evidence'))
  await assert.rejects(
    f.source.read('file:large.txt', first.fingerprint, 4096, cancel.signal),
    /cancel evidence/u
  )
})

void test('valid UTF-8 source containing NUL remains complete reviewable text', async (t) => {
  const f = await fixture(t)
  const bytes = Buffer.from("export const fixture = '中文\0suffix';\n")
  await writeFile(join(f.workspace, 'fixture.js'), bytes)
  const result = await f.source.capture(['file:fixture.js'], 200, signal)
  assert.equal(result.fingerprint.status, 'versioned')
  assert.deepEqual(result.issues, [])
  assert.equal(result.materials[0]?.text, bytes.toString('utf8'))
  const transported = JSON.parse(JSON.stringify(result.materials))
  assert.deepEqual(Buffer.from(transported[0].text), bytes)
  if (result.fingerprint.status === 'versioned')
    assert.equal(
      result.fingerprint.artifacts[0]?.contentHash,
      createHash('sha256').update(bytes).digest('hex')
    )
  assert.deepEqual(await readFile(join(f.workspace, 'fixture.js')), bytes)
})

void test('complete Unicode and BOM bytes match their content hashes; repeat snapshots stay stable', async (t) => {
  const f = await fixture(t)
  const body = '\ufeff示例🙂\n'
  await writeFile(join(f.workspace, 'example.txt'), body)
  const first = await f.source.capture(['file:example.txt'], 100, signal)
  const next = await f.source.capture(['file:example.txt'], 100, signal)
  assert.equal(first.fingerprint.status, 'versioned')
  assert.deepEqual(first, next)
  assert.equal(first.materials[0]?.text, body)
  if (first.fingerprint.status === 'versioned')
    assert.equal(
      first.fingerprint.artifacts[0]?.contentHash,
      createHash('sha256').update(body).digest('hex')
    )
})

void test('large artifacts are fully hashed without treating their metadata as file contents', async (t) => {
  const f = await fixture(t)
  const bytes = Buffer.from('记录🙂\n'.repeat(180_000))
  await writeFile(join(f.workspace, 'measurements.ndjson'), bytes)
  await writeFile(join(f.workspace, 'validator.js'), 'export const validation = true\n')
  const result = await f.source.capture(
    ['file:measurements.ndjson', 'file:validator.js'],
    4096,
    signal
  )
  assert.equal(result.fingerprint.status, 'versioned')
  assert.deepEqual(result.issues, [])
  const metadata = {
    bytes: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  }
  assert.deepEqual(result.materials[0], {
    identity: 'file:measurements.ndjson',
    text: JSON.stringify(metadata),
    metadata,
  })
  assert.equal(result.materials[1]?.text, 'export const validation = true\n')
  assert(result.materials.reduce((sum, item) => sum + Buffer.byteLength(item.text), 0) <= 4096)
  if (result.fingerprint.status === 'versioned')
    assert.equal(result.fingerprint.artifacts[0]?.contentHash, metadata.sha256)
  assert.deepEqual(
    await f.source.capture(['file:measurements.ndjson', 'file:validator.js'], 4096, signal),
    result
  )
})

void test('large binary artifact metadata binds all bytes and changes after a middle-byte edit', async (t) => {
  const f = await fixture(t)
  const path = join(f.workspace, 'archive.bin')
  const bytes = Buffer.alloc(200_001, 0xff)
  await writeFile(path, bytes)
  const first = await f.source.capture(['file:archive.bin'], 512, signal)
  bytes[100_000] = 0
  await writeFile(path, bytes)
  const second = await f.source.capture(['file:archive.bin'], 512, signal)
  assert(first.fingerprint.status === 'versioned' && second.fingerprint.status === 'versioned')
  assert.notEqual(
    first.fingerprint.artifacts[0]?.contentHash,
    second.fingerprint.artifacts[0]?.contentHash
  )
  assert.equal(
    second.fingerprint.artifacts[0]?.contentHash,
    createHash('sha256').update(bytes).digest('hex')
  )
  // 元数据 token 不保证在文件系统的同一个时钟刻度内改变；完整内容哈希仍必须拒绝旧授权。
  await assert.rejects(
    f.source.read('file:archive.bin', first.fingerprint, 512, signal),
    /变化|changed/iu
  )
})

void test('an early near-budget file preserves room for later artifact evidence', async (t) => {
  const f = await fixture(t)
  const data = 'x'.repeat(999_990)
  const validator = '// validate the exact data\n'.repeat(40)
  await writeFile(join(f.workspace, 'events.txt'), data)
  await writeFile(join(f.workspace, 'validator.mjs'), validator)
  const result = await f.source.capture(
    ['file:events.txt', 'file:validator.mjs'],
    1_000_000,
    signal
  )
  assert.equal(result.fingerprint.status, 'versioned')
  assert.deepEqual(result.issues, [])
  assert.deepEqual(result.materials[0]?.metadata, {
    bytes: Buffer.byteLength(data),
    sha256: createHash('sha256').update(data).digest('hex'),
  })
  assert.equal(result.materials[1]?.text, validator)
  assert(result.materials.reduce((sum, item) => sum + Buffer.byteLength(item.text), 0) <= 1_000_000)
})

void test('several files share descriptor space while small exact-fit text remains complete', async (t) => {
  const f = await fixture(t)
  const large = 'z'.repeat(350)
  const identities = ['file:first', 'file:second', 'file:third']
  for (const identity of identities) await writeFile(join(f.workspace, identity.slice(5)), large)
  const result = await f.source.capture(identities, 400, signal)
  assert.equal(result.fingerprint.status, 'versioned')
  assert.equal(result.materials.length, 3)
  assert(result.materials.every((item) => item.metadata?.bytes === large.length))
  assert(result.materials.reduce((sum, item) => sum + Buffer.byteLength(item.text), 0) <= 400)
  await writeFile(join(f.workspace, 'first'), '12345')
  await writeFile(join(f.workspace, 'second'), '67890')
  const exact = await f.source.capture(identities.slice(0, 2), 10, signal)
  assert.equal(exact.fingerprint.status, 'versioned')
  assert.deepEqual(
    exact.materials.map((item) => item.text),
    ['12345', '67890']
  )
  assert(exact.materials.every((item) => item.metadata === undefined))
})

void test('content restored to A with restored mtime still changes the version; authorization changes also invalidate it', async (t) => {
  const f = await fixture(t)
  const path = join(f.workspace, 'source.txt')
  await writeFile(path, 'A')
  const metadata = await stat(path)
  const a = await f.source.capture(['file:source.txt'], 100, signal)
  await writeFile(path, 'B')
  await writeFile(path, 'A')
  await utimes(path, metadata.atime, metadata.mtime)
  const restored = await f.source.capture(['file:source.txt'], 100, signal)
  assert(a.fingerprint.status === 'versioned' && restored.fingerprint.status === 'versioned')
  assert.equal(a.materials[0]?.text, restored.materials[0]?.text)
  assert.notEqual(a.fingerprint.token, restored.fingerprint.token)
  await chmod(path, 0o400)
  const changed = await f.source.capture(['file:source.txt'], 100, signal)
  assert(changed.fingerprint.status === 'versioned')
  assert.notEqual(restored.fingerprint.authorization, changed.fingerprint.authorization)
})

void test('missing, oversized and invalid UTF-8 files leave explicit gaps', async (t) => {
  const f = await fixture(t)
  await writeFile(join(f.workspace, 'large.txt'), 'abcdefghij')
  await writeFile(join(f.workspace, 'binary.dat'), Buffer.from([0, 255, 1]))
  await writeFile(join(f.workspace, 'encoding.txt'), Buffer.from([0xff]))
  for (const identity of ['missing', 'large.txt', 'binary.dat', 'encoding.txt']) {
    const result = await f.source.capture([`file:${identity}`], 8, signal)
    assert.equal(result.fingerprint.status, 'unknown', identity)
    assert(result.issues.length > 0, identity)
    assert.deepEqual(result.materials, [], identity)
  }
})

void test('workspace escape and symlink ancestors never produce reviewable external contents', async (t) => {
  const f = await fixture(t)
  await writeFile(join(f.root, 'outside.txt'), 'outside-sentinel')
  await symlink(f.root, join(f.workspace, 'escape'))
  for (const identity of [
    'file:../outside.txt',
    'file:escape/outside.txt',
    `file:${join(f.root, 'outside.txt')}`,
  ]) {
    const result = await f.source.capture([identity], 200, signal)
    assert.equal(result.fingerprint.status, 'unknown')
    assert(!JSON.stringify(result.materials).includes('outside-sentinel'))
  }
  assert.equal(await readFile(join(f.root, 'outside.txt'), 'utf8'), 'outside-sentinel')
})

void test('one unavailable identity preserves readable neighbors without authorizing a partial snapshot', async (t) => {
  const f = await fixture(t)
  await writeFile(join(f.workspace, 'source.txt'), 'workspace source')
  await writeFile(join(f.root, 'outside.txt'), 'outside-sentinel')
  await symlink(f.root, join(f.workspace, 'escape'))
  for (const identity of [
    'file:../outside.txt',
    'file:missing/result.txt',
    'file:escape/outside.txt',
  ]) {
    for (const identities of [
      [identity, 'file:source.txt'],
      ['file:source.txt', identity],
    ]) {
      const result = await f.source.capture(identities, 400, signal)
      assert.equal(result.fingerprint.status, 'unknown')
      assert.deepEqual(result.materials, [
        { identity: 'file:source.txt', text: 'workspace source', metadata: undefined },
      ])
      assert(result.issues.some((issue) => issue.includes(identity)))
      assert(!JSON.stringify(result.materials).includes('outside-sentinel'))
      await assert.rejects(
        f.source.read('file:source.txt', result.fingerprint, 400, signal),
        /authorized/iu
      )
    }
  }
  const complete = await f.source.capture(['file:source.txt'], 400, signal)
  assert.equal(complete.fingerprint.status, 'versioned')
  assert.deepEqual(complete.issues, [])
})

void test('cancellation remains cancellation and total bytes are bounded across all artifacts', async (t) => {
  const f = await fixture(t)
  await writeFile(join(f.workspace, 'one'), '12345')
  await writeFile(join(f.workspace, 'two'), '67890')
  const result = await f.source.capture(['file:one', 'file:two'], 8, signal)
  assert.equal(result.fingerprint.status, 'unknown')
  assert(result.materials.reduce((sum, item) => sum + Buffer.byteLength(item.text), 0) <= 8)
  await assert.rejects(f.source.capture(['file:one'], 100, AbortSignal.abort()))
})
