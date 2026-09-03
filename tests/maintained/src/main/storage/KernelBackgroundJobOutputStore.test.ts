import assert from 'node:assert/strict'
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'

import { KernelBackgroundJobManager } from '@velaros-ai/agent'

import {
  DesktopKernelBackgroundJobOutputStore,
  KernelBackgroundJobOutputDirectoryName,
} from '../../../../../src/main/storage/chat/KernelBackgroundJobOutputStore'

async function withTempRoot(run: (root: string) => Promise<void> | void): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), 'velaros-background-output-'))
  try {
    await run(root)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

void describe('DesktopKernelBackgroundJobOutputStore', () => {
  void test('appends Unicode output and honors UTF-16 character offsets', async () => {
    await withTempRoot((root) => {
      const store = new DesktopKernelBackgroundJobOutputStore((sessionId) =>
        join(root, sessionId, 'archive')
      )

      store.append({ jobId: 'job-1', sessionId: 'session-a', chunk: 'A😀' })
      store.append({ jobId: 'job-1', sessionId: 'session-a', chunk: '中B' })

      assert.deepEqual(store.readAll({ jobId: 'job-1' }), {
        output: 'A😀中B',
        chars: 5,
        nextOffset: 5,
      })
      assert.deepEqual(store.read({ jobId: 'job-1', offset: 3 }), {
        output: '中B',
        chars: 5,
        nextOffset: 5,
      })
      assert.deepEqual(store.read({ jobId: 'job-1', offset: Number.POSITIVE_INFINITY }), {
        output: 'A😀中B',
        chars: 5,
        nextOffset: 5,
      })

      store.append({ jobId: ' job-with-spaces ', sessionId: 'session-a', chunk: 'exact' })
      assert.equal(store.readAll({ jobId: ' job-with-spaces ' })?.output, 'exact')
      assert.equal(store.readAll({ jobId: 'job-with-spaces' }), null)
    })
  })

  void test('uses opaque safe names and never projects an artifact path through Manager', async () => {
    await withTempRoot((root) => {
      const sessionId = '../../session/private'
      const jobId = '../../job/secret'
      const archive = join(root, 'private-chat-archive')
      const store = new DesktopKernelBackgroundJobOutputStore(() => archive)
      const manager = new KernelBackgroundJobManager({ outputStore: store, outputMaxChars: 1 })
      const job = manager.start({ id: jobId, sessionId, kind: 'sub-agent', label: 'worker' })

      manager.appendOutput(job.id, 'private output')
      manager.complete(job.id)

      assert.deepEqual(manager.snapshotOutputForSession(sessionId, job.id), {
        id: jobId,
        sessionId,
        kind: 'sub-agent',
        label: 'worker',
        status: 'completed',
        output: 'private output',
      })

      const partitionNames = readdirSync(join(archive, KernelBackgroundJobOutputDirectoryName))
      assert.equal(partitionNames.length, 1)
      assert.match(partitionNames[0] ?? '', /^session-[a-f0-9]{64}$/u)
      const fileNames = readdirSync(
        join(archive, KernelBackgroundJobOutputDirectoryName, partitionNames[0] ?? '')
      )
      assert.equal(fileNames.length, 1)
      assert.match(fileNames[0] ?? '', /^job-[a-f0-9]{64}\.utf16le$/u)
      assert.equal(
        fileNames.some((name) => name.includes('secret')),
        false
      )
    })
  })

  void test('drops one job or a session lineage without touching unrelated output', async () => {
    await withTempRoot((root) => {
      const store = new DesktopKernelBackgroundJobOutputStore((sessionId) =>
        join(root, sessionId, 'archive')
      )
      store.append({ jobId: 'job-a', sessionId: 'session-a', chunk: 'A' })
      store.append({
        jobId: 'job-child',
        sessionId: 'session-child',
        parentSessionId: 'session-a',
        chunk: 'child',
      })
      store.append({ jobId: 'job-b', sessionId: 'session-b', chunk: 'B' })

      store.dropJob('job-a')
      assert.equal(store.readAll({ jobId: 'job-a' }), null)
      assert.equal(store.readAll({ jobId: 'job-child' })?.output, 'child')

      store.dropSession('session-a')
      assert.equal(store.readAll({ jobId: 'job-child' }), null)
      assert.equal(store.readAll({ jobId: 'job-b' })?.output, 'B')
    })
  })

  void test('lets Manager retain memory and expose a path-free marker when artifact writes fail', async () => {
    await withTempRoot((root) => {
      const blockingFile = join(root, 'not-a-directory')
      writeFileSync(blockingFile, 'block')
      const store = new DesktopKernelBackgroundJobOutputStore(() => join(blockingFile, 'archive'))
      const manager = new KernelBackgroundJobManager({ outputStore: store })
      const job = manager.start({
        id: 'job-failed-artifact',
        sessionId: 'session-a',
        kind: 'sub-agent',
        label: 'worker',
      })

      manager.appendOutput(job.id, 'memory fallback')
      const snapshot = manager.snapshotOutputForSession('session-a', job.id)

      assert.equal(snapshot?.artifactError, 'background job output artifact append failed')
      assert.match(snapshot?.output ?? '', /memory fallback/u)
      assert.doesNotMatch(snapshot?.output ?? '', new RegExp(root, 'u'))
    })
  })

  void test('rejects owner changes and corrupt odd-byte artifacts', async () => {
    await withTempRoot((root) => {
      const store = new DesktopKernelBackgroundJobOutputStore((sessionId) =>
        join(root, sessionId, 'archive')
      )
      store.append({ jobId: 'job-1', sessionId: 'session-a', chunk: 'A' })
      assert.throws(
        () => store.append({ jobId: 'job-1', sessionId: 'session-b', chunk: 'B' }),
        /owner changed/u
      )

      const archive = join(root, 'session-c', 'archive')
      const corruptStore = new DesktopKernelBackgroundJobOutputStore(() => archive)
      corruptStore.append({ jobId: 'job-corrupt', sessionId: 'session-c', chunk: 'ok' })
      const sessionDirectory = readdirSync(join(archive, KernelBackgroundJobOutputDirectoryName))[0]
      const outputDirectory = join(
        archive,
        KernelBackgroundJobOutputDirectoryName,
        sessionDirectory ?? ''
      )
      const outputFile = readdirSync(outputDirectory)[0]
      mkdirSync(outputDirectory, { recursive: true })
      writeFileSync(join(outputDirectory, outputFile ?? ''), Buffer.from([0x41]))

      assert.throws(
        () => corruptStore.readAll({ jobId: 'job-corrupt' }),
        /background job output artifact read failed/u
      )
    })
  })
})
