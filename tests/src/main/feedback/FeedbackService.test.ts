import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { CloudFeedbackSubmission } from '@velaros/ipc'
import JSZip from 'jszip'

import {
  FeedbackService,
  type FeedbackServiceOptions,
} from '../../../../src/main/application/services/FeedbackService'

function createService(options: Partial<FeedbackServiceOptions> = {}) {
  return new FeedbackService({
    environment: {
      appVersion: '1.0.0',
      platform: 'darwin',
      architecture: 'arm64',
      osType: 'Darwin',
      osRelease: '25.0.0',
      runtime: { electron: '39.0.0', chrome: null, node: '22.0.0' },
    },
    readLogs: async () => [],
    upload: async () => ({ id: 'receipt' }),
    ...options,
  })
}

void test('all four cached packages remain submit-ready; preparing a fifth evicts only the oldest', async () => {
  const service = createService()
  const prepared = await Promise.all(
    ['one', 'two', 'three', 'four'].map((issue) => service.prepare(issue))
  )
  for (const item of prepared) assert.deepEqual(await service.submit(item.id), { id: 'receipt' })
  const pending = []
  for (const issue of ['one', 'two', 'three', 'four', 'five'])
    pending.push(await service.prepare(issue))
  await assert.rejects(service.submit(pending[0]!.id), { code: 'NOT_FOUND' })
  for (const item of pending.slice(1))
    assert.deepEqual(await service.submit(item.id), { id: 'receipt' })
})

void test('expiry uses the displayed deadline and discard releases the prepared package', async () => {
  let now = 1_000
  const service = createService({ now: () => now })
  const expired = await service.prepare('expired')
  now = Date.parse(expired.expiresAt)
  await assert.rejects(service.submit(expired.id), { code: 'NOT_FOUND' })
  const discarded = await service.prepare('discarded')
  service.discard(discarded.id)
  await assert.rejects(service.submit(discarded.id), { code: 'NOT_FOUND' })
  const valid = await service.prepare('valid')
  now = Date.parse(valid.expiresAt) - 1
  assert.deepEqual(await service.submit(valid.id), { id: 'receipt' })
})

void test('concurrent and reentrant submissions share one upload; completed evidence cannot be reused', async () => {
  let calls = 0
  let nested: Promise<{ readonly id: string }> | undefined
  let release!: (value: { readonly id: string }) => void
  const reply = new Promise<{ readonly id: string }>((resolve) => {
    release = resolve
  })
  const service = createService({
    upload: () => {
      calls += 1
      nested = service.submit(prepared.id)
      return reply
    },
  })
  const prepared = await service.prepare('problem')
  const first = service.submit(prepared.id)
  assert.equal(service.submit(prepared.id), first)
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(nested, first)
  assert.equal(calls, 1)
  release({ id: 'one-upload' })
  assert.deepEqual(await first, { id: 'one-upload' })
  await assert.rejects(service.submit(prepared.id), { code: 'NOT_FOUND' })
})

void test('failed upload retains evidence for an explicit retry without automatically retrying', async () => {
  let calls = 0
  const service = createService({
    upload: async () => {
      calls += 1
      if (calls === 1) throw new Error('network')
      return { id: 'retry' }
    },
  })
  const prepared = await service.prepare('problem')
  await assert.rejects(service.submit(prepared.id), /network/)
  assert.equal(calls, 1)
  assert.deepEqual(await service.submit(prepared.id), { id: 'retry' })
  assert.equal(calls, 2)
})

void test('preview, issue file, submitted text and redaction report describe the same sanitized evidence', async () => {
  const uploads: CloudFeedbackSubmission[] = []
  const service = createService({
    upload: async (submission) => {
      uploads.push(submission)
      return { id: 'safe' }
    },
  })
  const prepared = await service.prepare('problem for person@example.com')
  assert.equal(prepared.redactionCount, 1)
  assert.equal(prepared.messagePreview, 'problem for [REDACTED_EMAIL]')
  assert.equal(uploads.length, 0)
  await service.submit(prepared.id)
  const uploaded = uploads[0]
  assert(uploaded?.evidencePackage)
  assert.equal(uploaded.message, prepared.messagePreview)
  const archive = await JSZip.loadAsync(uploaded.evidencePackage.bytes)
  assert.equal(await archive.file('issue.md')!.async('string'), uploaded.message)
  const report = JSON.parse(await archive.file('redaction-report.json')!.async('string'))
  assert.equal(report.redactionCount, prepared.redactionCount)
  const environment = JSON.parse(
    await archive.file('diagnostics/environment.json')!.async('string')
  )
  assert.equal(environment.evidencePolicy.recentLogFiles, 0)
})

void test('empty feedback fails before reading logs or calling the upload port', async () => {
  const service = createService({
    readLogs: async () => {
      throw new Error('must not read logs')
    },
  })
  await assert.rejects(service.prepare('  '), { code: 'VALIDATION' })
})
