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

void test('missing, oversized, binary and invalid UTF-8 files leave explicit gaps', async (t) => {
  const f = await fixture(t)
  await writeFile(join(f.workspace, 'large.txt'), 'abcdefghij')
  await writeFile(join(f.workspace, 'binary.dat'), Buffer.from([0, 1]))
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

void test('a NUL diagnostic identifies the actual byte boundary without altering the artifact', async (t) => {
  const f = await fixture(t)
  const bytes = Buffer.from('中文\0suffix')
  await writeFile(join(f.workspace, 'note.md'), bytes)
  const result = await f.source.capture(['file:note.md'], 100, signal)
  assert.equal(result.fingerprint.status, 'unknown')
  assert.match(result.issues.join('\n'), /NUL.*6/)
  assert.deepEqual(await readFile(join(f.workspace, 'note.md')), bytes)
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
