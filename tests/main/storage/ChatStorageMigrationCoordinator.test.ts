import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { cp, mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, test } from 'bun:test'

import {
  ChatStorageMigrationCoordinator,
  storageMigrationSignaturePayload,
  type StorageMigrationPlanStep,
} from '../../../src/main/storage/migrations/ChatStorageMigrationCoordinator'

const roots: string[] = []

afterEach(async () => {
  const { rm } = await import('node:fs/promises')
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

async function createFixture(options: { outputVersion?: number } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'velaros-storage-migration-'))
  roots.push(root)
  const chatPath = join(root, 'chat')
  const backupsDirectory = join(root, 'backups')
  const workDirectory = join(root, 'work')
  await mkdir(join(chatPath, 'sessions', 'old-session'), { recursive: true })
  await writeFile(
    join(chatPath, 'storage-format.json'),
    JSON.stringify({
      schemaVersion: 1,
      formatVersion: 5,
      state: 'ready',
      appVersion: '0.5.0',
      updatedAt: '2026-01-01T00:00:00.000Z',
    })
  )

  const bytes = new TextEncoder().encode('signed-wasm-fixture')
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const unsignedStep: StorageMigrationPlanStep = {
    id: 'chat-v5-v6',
    sourceVersion: 5,
    targetVersion: 6,
    converterVersion: '1.0.0',
    runnerProtocolVersion: 1,
    signingKeyId: 'test-key',
    platform: `${process.platform}-${process.arch}`,
    file: 'chat-v5-v6.wasm',
    sha256,
    size: bytes.byteLength,
    signature: '',
  }
  const step = {
    ...unsignedStep,
    signature: sign(
      null,
      Buffer.from(storageMigrationSignaturePayload(unsignedStep)),
      privateKey
    ).toString('base64'),
  }
  const coordinator = new ChatStorageMigrationCoordinator({
    appVersion: '0.6.0',
    cloudBaseUrl: 'https://cloud.velaros.test',
    trustedPublicKeys: {
      'test-key': publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
    },
    paths: { chatPath, backupsDirectory, workDirectory },
    now: () => new Date('2026-07-12T12:00:00.000Z'),
    fetchImpl: (async (input) => {
      const url = String(input)
      if (url.includes('/resolve?')) {
        return Response.json({
          schemaVersion: 1,
          sourceVersion: 5,
          targetVersion: 6,
          platform: `${process.platform}-${process.arch}`,
          steps: [step],
        })
      }
      return new Response(bytes)
    }) as typeof fetch,
    runner: {
      async run(input) {
        await cp(input.sourceDirectory, input.destinationDirectory, { recursive: true })
        await writeFile(
          join(input.destinationDirectory, 'storage-format.json'),
          JSON.stringify({
            schemaVersion: 1,
            formatVersion: options.outputVersion ?? 6,
            state: 'ready',
            appVersion: 'converter',
            updatedAt: '2026-07-12T12:00:00.000Z',
          })
        )
      },
    },
  })
  return { coordinator, chatPath, backupsDirectory }
}

describe('ChatStorageMigrationCoordinator', () => {
  test('executes only the exact signed source-to-target step and atomically installs it', async () => {
    const fixture = await createFixture()
    expect(await fixture.coordinator.inspect()).toEqual({
      kind: 'migration-required',
      sourceVersion: 5,
    })
    const progress: number[] = []
    const result = await fixture.coordinator.migrate((event) => progress.push(event.percent))
    expect(result.status).toBe('migrated')
    const marker = JSON.parse(await readFile(join(fixture.chatPath, 'storage-format.json'), 'utf8'))
    expect(marker).toMatchObject({ formatVersion: 6, state: 'ready', appVersion: '0.6.0' })
    expect(progress.at(-1)).toBe(100)
    expect(
      await readFile(join(fixture.backupsDirectory, result.backupId, 'storage-format.json'), 'utf8')
    ).toContain('"formatVersion":5')
  })

  test('rejects a converter that writes the wrong target version and installs retryable unavailable shells', async () => {
    const fixture = await createFixture({ outputVersion: 7 })
    const result = await fixture.coordinator.migrate()
    expect(result.status).toBe('degraded')
    const marker = JSON.parse(await readFile(join(fixture.chatPath, 'storage-format.json'), 'utf8'))
    expect(marker).toMatchObject({
      formatVersion: 6,
      state: 'degraded',
      sourceVersion: 5,
      backupId: result.backupId,
    })
    const registry = JSON.parse(await readFile(join(fixture.chatPath, 'folders.json'), 'utf8'))
    expect(registry.folders[0]).toMatchObject({
      availability: 'migration-failed',
      unavailableState: { sourceVersion: 5, backupId: result.backupId },
    })
    expect(await fixture.coordinator.inspect()).toEqual({
      kind: 'migration-required',
      sourceVersion: 5,
    })
  })
})
