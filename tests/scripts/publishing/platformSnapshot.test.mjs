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
    execFileSync('tar', ['-czf', fileName, 'package'], { cwd: root })
    const bytes = await readFile(stagingArchive)
    const sha256 = createHash('sha256').update(bytes).digest('hex')
    const specification = `https://github.com/VelarOS-AI/VelarOS-Platform/releases/download/v0.6.57/${fileName}`
    const archive = path.join(root, `build/runtime-packages/${sha256}/${fileName}`)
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
      workspaces: { '': { dependencies: { '@velaros-ai/core': specification } } },
      packages: {
        '@velaros-ai/core': [`@velaros-ai/core@${specification}`, {}, integrity],
      },
    }
    assert.doesNotThrow(() => verifyPlatformSnapshotLock(snapshot, lock))
    const legacySpecification = `file:build/runtime-packages/${fileName}`
    assert.throws(
      () =>
        verifyPlatformSnapshotLock(snapshot, {
          workspaces: { '': { dependencies: { '@velaros-ai/core': legacySpecification } } },
          packages: {
            '@velaros-ai/core': [`@velaros-ai/core@${legacySpecification.slice(5)}`, {}, integrity],
          },
        }),
      /lock identity mismatch/u
    )
    assert.throws(
      () => verifyPlatformSnapshotLock(snapshot, { ...lock, workspaces: {} }),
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
    execFileSync('tar', ['-czf', fileName, 'package'], { cwd: root })
    const rebuiltBytes = await readFile(stagingArchive)
    const rebuiltHash = createHash('sha256').update(rebuiltBytes).digest('hex')
    const rebuiltIntegrity = `sha512-${createHash('sha512').update(rebuiltBytes).digest('base64')}`
    assert.notEqual(rebuiltHash, sha256)
    const rebuiltSpecification = specification.replace('v0.6.57', 'v0.6.58')
    const rebuiltArchive = path.join(root, `build/runtime-packages/${rebuiltHash}/${fileName}`)
    await mkdir(path.dirname(rebuiltArchive), { recursive: true })
    await rename(stagingArchive, rebuiltArchive)
    snapshot.tag = 'v0.6.58'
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
        workspaces: { '': { dependencies: { '@velaros-ai/core': rebuiltSpecification } } },
        packages: {
          '@velaros-ai/core': [`@velaros-ai/core@${rebuiltSpecification}`, {}, rebuiltIntegrity],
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

test('repository release snapshot accepts the actual Bun overrides lock', async () => {
  const { default: ts } = await import('typescript')
  const root = new URL('../../../', import.meta.url)
  const snapshot = JSON.parse(
    await readFile(new URL('resources/runtime-snapshot.json', root), 'utf8')
  )
  const parsed = ts.parseConfigFileTextToJson(
    'bun.lock',
    await readFile(new URL('bun.lock', root), 'utf8')
  )
  assert.equal(parsed.error, undefined)
  assert.doesNotThrow(() => verifyPlatformSnapshotLock(snapshot, parsed.config))
})

test('snapshot overrides cover transitive packages and reject conflicting sources', () => {
  const entry = { name: '@velaros-ai/context', fileName: 'context.tgz', integrity: 'sha512-test' }
  const snapshot = { repository: 'VelarOS-AI/VelarOS-Platform', tag: 'v0.6.102', packages: [entry] }
  const specification = `https://github.com/${snapshot.repository}/releases/download/${snapshot.tag}/${entry.fileName}`
  const lock = {
    overrides: { [entry.name]: specification },
    packages: { [entry.name]: [`${entry.name}@${specification}`, {}, entry.integrity] },
  }
  assert.doesNotThrow(() => verifyPlatformSnapshotLock(snapshot, lock))
  assert.throws(
    () => verifyPlatformSnapshotLock(snapshot, { ...lock, overrides: {} }),
    /lock identity mismatch/u
  )
  assert.throws(
    () =>
      verifyPlatformSnapshotLock(snapshot, {
        ...lock,
        overrides: { [entry.name]: 'https://unexpected.invalid/context.tgz' },
        workspaces: { '': { dependencies: { [entry.name]: specification } } },
      }),
    /lock identity mismatch/u
  )
})
