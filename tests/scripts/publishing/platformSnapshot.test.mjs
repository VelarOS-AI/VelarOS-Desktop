import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

import {
  verifyPlatformSnapshot,
  verifyPlatformSnapshotLock,
} from '../../../scripts/publishing/platformSnapshot.mjs'

test('local release snapshots verify archive bytes, package identity and the complete dependency lock', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'velaros-snapshot-test-'))
  try {
    const fileName = 'velaros-ai-core-0.4.3.tgz'
    const stagingArchive = path.join(root, fileName)
    await mkdir(path.join(root, 'package'))
    await mkdir(path.join(root, 'resources'))
    await writeFile(
      path.join(root, 'package/package.json'),
      JSON.stringify({ name: '@velaros-ai/core', version: '0.4.3' })
    )
    execFileSync('tar', ['-czf', stagingArchive, '-C', root, 'package'])
    const bytes = await readFile(stagingArchive)
    const sha256 = createHash('sha256').update(bytes).digest('hex')
    const specification = `file:build/runtime-packages/${sha256}/${fileName}`
    const archive = path.join(root, specification.slice(5))
    await mkdir(path.dirname(archive), { recursive: true })
    await rename(stagingArchive, archive)
    const integrity = `sha512-${createHash('sha512').update(bytes).digest('base64')}`
    const snapshot = {
      schemaVersion: 1,
      repository: 'VelarOS-AI/VelarOS-Platform',
      tag: 'v0.6.57',
      sourceCommit: 'a'.repeat(40),
      packages: [
        {
          name: '@velaros-ai/core',
          version: '0.4.3',
          fileName,
          sizeBytes: bytes.length,
          sha256,
          integrity,
        },
      ],
    }
    const snapshotFile = path.join(root, 'resources/runtime-snapshot.json')
    await writeFile(snapshotFile, JSON.stringify(snapshot))
    assert.deepEqual(await verifyPlatformSnapshot(root), snapshot)
    snapshot.packages[0].source = {
      repository: 'unexpected/source',
      tag: 'v0.4.3',
      sourceCommit: 'b'.repeat(40),
    }
    await writeFile(snapshotFile, JSON.stringify(snapshot))
    await assert.rejects(verifyPlatformSnapshot(root), /Invalid dependency snapshot source/u)
    delete snapshot.packages[0].source
    await writeFile(snapshotFile, JSON.stringify(snapshot))

    const lock = {
      overrides: { '@velaros-ai/core': specification },
      packages: {
        '@velaros-ai/core': [`@velaros-ai/core@${specification.slice(5)}`, {}, integrity],
      },
    }
    assert.doesNotThrow(() => verifyPlatformSnapshotLock(snapshot, lock))
    const legacySpecification = `file:build/runtime-packages/${fileName}`
    assert.throws(
      () =>
        verifyPlatformSnapshotLock(snapshot, {
          overrides: { '@velaros-ai/core': legacySpecification },
          packages: {
            '@velaros-ai/core': [`@velaros-ai/core@${legacySpecification.slice(5)}`, {}, integrity],
          },
        }),
      /lock identity mismatch/u
    )
    assert.throws(
      () => verifyPlatformSnapshotLock(snapshot, { ...lock, overrides: {} }),
      /lock identity mismatch/u
    )
    assert.throws(
      () =>
        verifyPlatformSnapshotLock(snapshot, {
          ...lock,
          packages: {
            '@velaros-ai/core': [lock.packages['@velaros-ai/core'][0], {}, 'sha512-tampered'],
          },
        }),
      /lock identity mismatch/u
    )
    await writeFile(archive, 'tampered archive')
    await assert.rejects(verifyPlatformSnapshot(root), /integrity mismatch/u)
    await writeFile(archive, bytes)
    // 同版本在新发布中重建后必须使用新地址，不能继续命中旧 file: 锁与缓存。
    await writeFile(
      path.join(root, 'package/package.json'),
      JSON.stringify({ name: '@velaros-ai/core', version: '0.4.3', description: 'rebuilt' })
    )
    execFileSync('tar', ['-czf', stagingArchive, '-C', root, 'package'])
    const rebuiltBytes = await readFile(stagingArchive)
    const rebuiltHash = createHash('sha256').update(rebuiltBytes).digest('hex')
    const rebuiltIntegrity = `sha512-${createHash('sha512').update(rebuiltBytes).digest('base64')}`
    assert.notEqual(rebuiltHash, sha256)
    const rebuiltSpecification = `file:build/runtime-packages/${rebuiltHash}/${fileName}`
    const rebuiltArchive = path.join(root, rebuiltSpecification.slice(5))
    await mkdir(path.dirname(rebuiltArchive), { recursive: true })
    await rename(stagingArchive, rebuiltArchive)
    Object.assign(snapshot.packages[0], {
      sizeBytes: rebuiltBytes.length,
      sha256: rebuiltHash,
      integrity: rebuiltIntegrity,
    })
    await writeFile(snapshotFile, JSON.stringify(snapshot))
    assert.deepEqual(await verifyPlatformSnapshot(root), snapshot)
    assert.deepEqual(await readFile(archive), bytes)
    assert.throws(() => verifyPlatformSnapshotLock(snapshot, lock), /lock identity mismatch/u)
    assert.doesNotThrow(() =>
      verifyPlatformSnapshotLock(snapshot, {
        overrides: { '@velaros-ai/core': rebuiltSpecification },
        packages: {
          '@velaros-ai/core': [
            `@velaros-ai/core@${rebuiltSpecification.slice(5)}`,
            {},
            rebuiltIntegrity,
          ],
        },
      })
    )
    snapshot.packages[0].fileName = '../outside.tgz'
    await writeFile(snapshotFile, JSON.stringify(snapshot))
    await assert.rejects(verifyPlatformSnapshot(root), /Invalid Platform snapshot package/u)
  } finally {
    assert.equal(path.dirname(path.resolve(root)), path.resolve(tmpdir()))
    assert.ok(path.basename(root).startsWith('velaros-snapshot-test-'))
    await rm(root, { recursive: true, force: true })
  }
})
