import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

import {
  verifyInstalledPlatform,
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
    assert.throws(
      () =>
        verifyPlatformSnapshotLock(snapshot, {
          ...lock,
          workspaces: {
            ...lock.workspaces,
            'packages/ipc': { dependencies: { '@velaros-ai/core': '0.4.3' } },
          },
        }),
      /lock identity mismatch/u
    )
    assert.throws(
      () =>
        verifyPlatformSnapshotLock(snapshot, {
          ...lock,
          packages: {
            ...lock.packages,
            '@velaros/ipc/@velaros-ai/core': lock.packages['@velaros-ai/core'],
          },
        }),
      /lock identity mismatch/u
    )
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
    snapshot.packages[0].fileName = fileName
    await writeFile(
      path.join(root, 'package/package.json'),
      JSON.stringify({ name: '@velaros-ai/core', version: '0.4.3', overrides: {} })
    )
    execFileSync('tar', ['-czf', fileName, 'package'], { cwd: root })
    const overrideBytes = await readFile(stagingArchive)
    const overrideHash = createHash('sha256').update(overrideBytes).digest('hex')
    const overrideArchive = path.join(root, `build/runtime-packages/${overrideHash}/${fileName}`)
    await mkdir(path.dirname(overrideArchive), { recursive: true })
    await rename(stagingArchive, overrideArchive)
    Object.assign(snapshot.packages[0], {
      sizeBytes: overrideBytes.length,
      sha256: overrideHash,
      integrity: `sha512-${createHash('sha512').update(overrideBytes).digest('base64')}`,
    })
    await writeFile(snapshotFile, JSON.stringify(snapshot))
    await assert.rejects(verifyPlatformSnapshot(root), /archive must not contain overrides/u)
  } finally {
    assert.equal(path.dirname(path.resolve(root)), path.resolve(tmpdir()))
    assert.ok(path.basename(root).startsWith('velaros-snapshot-test-'))
    await rm(root, { recursive: true, force: true })
  }
})

test('repository release snapshot uses direct archives without manifest or lock overrides', async () => {
  const { default: ts } = await import('typescript')
  const root = new URL('../../../', import.meta.url)
  const manifest = JSON.parse(await readFile(new URL('package.json', root), 'utf8'))
  assert.equal(Object.hasOwn(manifest, 'overrides'), false)
  assert.equal(Object.hasOwn(manifest, 'resolutions'), false)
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

test('formal snapshots reject overrides even when direct archive identities agree', () => {
  const entry = { name: '@velaros-ai/context', fileName: 'context.tgz', integrity: 'sha512-test' }
  const snapshot = { repository: 'VelarOS-AI/VelarOS-Platform', tag: 'v0.6.102', packages: [entry] }
  const specification = `https://github.com/${snapshot.repository}/releases/download/${snapshot.tag}/${entry.fileName}`
  const lock = {
    workspaces: { '': { devDependencies: { [entry.name]: specification } } },
    packages: { [entry.name]: [`${entry.name}@${specification}`, {}, entry.integrity] },
  }
  assert.doesNotThrow(() => verifyPlatformSnapshotLock(snapshot, lock))
  assert.throws(
    () => verifyPlatformSnapshotLock(snapshot, { ...lock, overrides: {} }),
    /must not contain overrides/u
  )
  assert.throws(
    () => verifyPlatformSnapshotLock(snapshot, { ...lock, resolutions: {} }),
    /must not contain overrides or resolutions/u
  )
  assert.throws(
    () =>
      verifyPlatformSnapshotLock(snapshot, {
        ...lock,
        overrides: { [entry.name]: specification },
      }),
    /must not contain overrides/u
  )
})

test('release preflight rejects a linked Platform even when both packages have the expected version', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'velaros-release-link-'))
  try {
    const modules = path.join(root, 'node_modules/@velaros-ai')
    await mkdir(modules, { recursive: true })
    const packages = []
    for (const id of ['velaros', 'capabilities']) {
      const entry = {
        name: '@velaros-ai/' + id,
        version: '1.0.7',
        fileName: id + '.tgz',
        integrity: 'digest',
      }
      packages.push(entry)
      const dir = path.join(root, id)
      await mkdir(dir)
      await writeFile(path.join(dir, 'package.json'), JSON.stringify(entry))
      await symlink(dir, path.join(modules, id), 'junction')
    }
    const snapshot = { tag: 'v1.0.7', repository: 'test', packages }
    const dependencies = Object.fromEntries(
      packages.map(({ name, fileName }) => [
        name,
        'https://github.com/test/releases/download/v1.0.7/' + fileName,
      ])
    )
    const locked = Object.fromEntries(
      packages.map(({ name }) => [name, [name + '@' + dependencies[name], 'digest']])
    )
    await writeFile(
      path.join(root, 'bun.lock'),
      JSON.stringify({ workspaces: { '': { dependencies } }, packages: locked })
    )
    await assert.rejects(verifyInstalledPlatform(root, snapshot), /local link/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

for (const id of ['host-runtime', 'host-build', 'engineering'])
  test(id + ' pins its own release and rejects a base tag', async () => {
    const root = path.resolve(import.meta.dirname, '../../..')
    const snapshot = JSON.parse(
      await readFile(path.join(root, 'resources/runtime-snapshot.json'), 'utf8')
    )
    const manifest = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'))
    const name = '@velaros-ai/' + id
    const entry = snapshot.packages.find((item) => item.name === name)
    assert.ok(entry)
    const source = entry.source
    assert.equal(source.repository, 'VelarOS-AI/VelarOS-Platform')
    assert.equal(source.tag, id + '@' + entry.version)
    assert.equal(
      manifest.devDependencies[name],
      'https://github.com/' +
        source.repository +
        '/releases/download/' +
        encodeURIComponent(source.tag) +
        '/' +
        entry.fileName
    )
    const tmp = await mkdtemp(path.join(tmpdir(), 'velaros-host-release-'))
    try {
      await mkdir(path.join(tmp, 'resources'))
      source.tag = 'v' + entry.version
      await writeFile(path.join(tmp, 'resources/runtime-snapshot.json'), JSON.stringify(snapshot))
      await assert.rejects(verifyPlatformSnapshot(tmp), /Invalid dependency snapshot source/)
    } finally {
      await rm(tmp, { force: true, recursive: true })
    }
  })
