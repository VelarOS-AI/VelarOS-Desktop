import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { createNodeCompletionValidationHost } from '@velaros-ai/velaros'

import { WorkspaceCompletionArtifacts } from '../../../../../src/main/infrastructure/storage/WorkspaceCompletionArtifacts'

const hash = (value: string) => createHash('sha256').update(value).digest('hex')
const signal = new AbortController().signal
const nodeProbe = spawnSync('node', ['-p', 'process.execPath'], {
  encoding: 'utf8',
  timeout: 5000,
})
const node = nodeProbe.status === 0 ? nodeProbe.stdout.trim() : undefined

async function fixture(t: { after(cleanup: () => Promise<void>): void }) {
  const root = await mkdtemp(join(tmpdir(), 'desktop-validation-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const source = 'export const value = 42;'
  await writeFile(join(root, 'module.mjs'), source)
  const artifacts = new WorkspaceCompletionArtifacts(root)
  const snapshot = await artifacts.capture(['file:module.mjs'], 1000, signal)
  const lifetime = new AbortController()
  const host = createNodeCompletionValidationHost({
    workspace: root,
    artifacts,
    executable: node ?? '',
    signal: lifetime.signal,
  })
  const request = {
    requirementIds: ['R1'],
    artifacts: [{ identity: 'file:module.mjs', sha256: hash(source) }],
    fingerprint: snapshot.fingerprint,
    timeoutMs: 10000,
    maxOutputBytes: 4096,
    code: `import assert from 'node:assert/strict'; const files=JSON.parse(process.env.VELAR_REVIEW_INPUTS); const {value}=await import(files['file:module.mjs']); assert.equal(value,42);console.log('verified');`,
  }
  return { root, source, artifacts, lifetime, host, request }
}

void test(
  'Desktop copies current versioned artifacts into the real independent Node host',
  { skip: process.platform !== 'darwin' || !node },
  async (t) => {
    const f = await fixture(t)
    const result = await f.host.execute(f.request, signal)
    assert.equal(result.status, 'passed', JSON.stringify(result))
    assert.equal(result.stdout.trim(), 'verified')
    assert.equal(result.cleanupComplete, true)
    assert.equal(await readFile(join(f.root, 'module.mjs'), 'utf8'), f.source)
    const current = await f.artifacts.capture(['file:module.mjs'], 1000, signal)
    assert.deepEqual(current.fingerprint, f.request.fingerprint)
  }
)

void test('Desktop refuses stale artifacts and unlisted identities before executing validation', async (t) => {
  const f = await fixture(t)
  await writeFile(join(f.root, 'module.mjs'), 'export const value = 43;')
  const stale = await f.host.execute(f.request, signal)
  assert.equal(stale.status, 'unavailable')
  assert.match(stale.issue ?? '', /changed|变化/iu)
  const unknown = await f.host.execute(
    { ...f.request, artifacts: [{ identity: 'file:../outside', sha256: hash(f.source) }] },
    signal
  )
  assert.equal(unknown.status, 'unavailable')
  assert.equal(unknown.cleanupComplete, true)
})

void test('Desktop authorization revocation cancels validation before any code runs', async (t) => {
  const f = await fixture(t)
  f.lifetime.abort(new Error('workspace authorization revoked'))
  const result = await f.host.execute(f.request, signal)
  assert.equal(result.status, 'unavailable')
  assert.equal(result.cancelled, true)
  assert.equal(result.stdout, '')
  assert.equal(result.cleanupComplete, true)
})
