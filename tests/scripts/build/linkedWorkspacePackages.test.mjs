import assert from 'node:assert/strict'
import { mkdir, mkdtemp, realpath, rm, symlink, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join, parse, relative, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import {
  assertInstalledVelarosPackageVersions,
  installedVelarosPackageDistFingerprint,
  isLinkedPackageDistPath,
  isPathInside,
  linkedPackageDistFingerprint,
  linkedPackageExportsReady,
  listLinkedVelarosPackageRoots,
} from '../../../scripts/build/linkedWorkspacePackages.mjs'

test('real linked packages preserve cross-drive and same-prefix directory boundaries', async (t) => {
  const repository = fileURLToPath(new URL('../../../', import.meta.url))
  await mkdir(join(repository, 'scratchpad'), { recursive: true })
  const workspaceParent = await realpath(join(repository, 'scratchpad'))
  const temporaryParent = await realpath(tmpdir())
  const owned = []
  t.after(async () => {
    for (const [directory, parent, prefix] of owned) {
      const actual = await realpath(directory)
      assert.equal(dirname(actual), parent)
      assert.ok(basename(actual).startsWith(prefix))
      await rm(actual, { recursive: true, force: true })
    }
  })
  const workspace = await mkdtemp(join(workspaceParent, 'linked-boundary-'))
  owned.push([workspace, workspaceParent, 'linked-boundary-'])
  const external = await mkdtemp(join(temporaryParent, 'velaros-linked-boundary-'))
  owned.push([external, temporaryParent, 'velaros-linked-boundary-'])
  const desktop = join(workspace, 'desktop')
  const packages = [
    { name: '@velaros-ai/external-fixture', root: external },
    { name: '@velaros-ai/prefix-fixture', root: join(desktop, 'node_modules-other', 'package') },
  ]
  await mkdir(join(desktop, 'node_modules/@velaros-ai'), { recursive: true })
  await writeFile(
    join(desktop, 'package.json'),
    JSON.stringify({
      dependencies: Object.fromEntries(packages.map(({ name }) => [name, '0.0.0'])),
    })
  )
  for (const entry of packages) {
    await mkdir(join(entry.root, 'dist'), { recursive: true })
    await mkdir(join(entry.root, 'modules/runtime'), { recursive: true })
    await writeFile(
      join(entry.root, 'package.json'),
      JSON.stringify({
        name: entry.name,
        exports: { '.': './dist/index.js', './runtime': './modules/runtime/index.js' },
      })
    )
    await writeFile(join(entry.root, 'dist/index.js'), 'export {}\n')
    await writeFile(join(entry.root, 'modules/runtime/index.js'), 'export {}\n')
    await symlink(
      entry.root,
      join(desktop, 'node_modules', entry.name),
      process.platform === 'win32' ? 'junction' : 'dir'
    )
    assert.equal(isPathInside(entry.root, join(desktop, 'node_modules')), false)
  }
  if (parse(workspace).root.toLowerCase() !== parse(external).root.toLowerCase()) {
    assert.equal(isAbsolute(relative(join(desktop, 'node_modules'), external)), true)
    t.diagnostic(`real cross-drive junction: ${parse(workspace).root} → ${parse(external).root}`)
  }
  const linked = listLinkedVelarosPackageRoots(desktop)
  assert.deepEqual(linked.map(({ name }) => name).sort(), packages.map(({ name }) => name).sort())
  for (const entry of linked) {
    assert.equal(isLinkedPackageDistPath(join(entry.logicalRoot, 'dist/index.js'), linked), true)
    assert.equal(
      isLinkedPackageDistPath(join(entry.realRoot, 'modules/runtime/index.js'), linked),
      true
    )
    assert.equal(
      isLinkedPackageDistPath(join(entry.logicalRoot, 'modules/runtime/index.js'), linked),
      true
    )
    assert.equal(
      isLinkedPackageDistPath(join(entry.realRoot, 'dist-other/index.js'), linked),
      false
    )
  }
})

test('development startup rejects stale installed Platform package versions', async () => {
  const root = await mkdtemp(join(tmpdir(), 'velaros-stale-installed-package-'))
  const desktopRoot = resolve(root, 'desktop')
  const packageRoot = resolve(desktopRoot, 'node_modules/@velaros-ai/ui')
  try {
    await mkdir(packageRoot, { recursive: true })
    await writeFile(
      resolve(desktopRoot, 'package.json'),
      JSON.stringify({ dependencies: { '@velaros-ai/ui': '^0.2.26' } })
    )
    await writeFile(
      resolve(packageRoot, 'package.json'),
      JSON.stringify({ name: '@velaros-ai/ui', version: '0.2.25' })
    )

    assert.throws(
      () => assertInstalledVelarosPackageVersions(desktopRoot),
      /声明 \^0\.2\.26，当前 0\.2\.25/
    )
    await writeFile(
      resolve(packageRoot, 'package.json'),
      JSON.stringify({ name: '@velaros-ai/ui', version: '0.2.26' })
    )
    assert.doesNotThrow(() => assertInstalledVelarosPackageVersions(desktopRoot))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('development startup leaves git-pinned packages to bun install', async () => {
  const root = await mkdtemp(join(tmpdir(), 'velaros-git-pinned-package-'))
  const desktopRoot = resolve(root, 'desktop')
  const packageRoot = resolve(desktopRoot, 'node_modules/@velaros-ai/example')
  try {
    await mkdir(packageRoot, { recursive: true })
    await writeFile(
      resolve(desktopRoot, 'package.json'),
      JSON.stringify({
        devDependencies: {
          '@velaros-ai/example': 'github:example/package#1111111111111111111111111111111111111111',
        },
      })
    )
    await writeFile(
      resolve(packageRoot, 'package.json'),
      JSON.stringify({ name: '@velaros-ai/example', version: '0.3.2' })
    )

    assert.doesNotThrow(() => assertInstalledVelarosPackageVersions(desktopRoot))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('development startup rejects stale Platform packages nested in a workspace', async () => {
  const root = await mkdtemp(join(tmpdir(), 'velaros-stale-workspace-package-'))
  const desktopRoot = resolve(root, 'desktop')
  const workspaceRoot = resolve(desktopRoot, 'packages/ipc')
  const rootPackage = resolve(desktopRoot, 'node_modules/@velaros-ai/model')
  const nestedPackage = resolve(workspaceRoot, 'node_modules/@velaros-ai/model')
  try {
    await mkdir(rootPackage, { recursive: true })
    await mkdir(nestedPackage, { recursive: true })
    await writeFile(
      resolve(desktopRoot, 'package.json'),
      JSON.stringify({ workspaces: ['packages/*'] })
    )
    await writeFile(
      resolve(workspaceRoot, 'package.json'),
      JSON.stringify({ dependencies: { '@velaros-ai/model': '^0.4.12' } })
    )
    await writeFile(
      resolve(rootPackage, 'package.json'),
      JSON.stringify({ name: '@velaros-ai/model', version: '0.4.12' })
    )
    await writeFile(
      resolve(nestedPackage, 'package.json'),
      JSON.stringify({ name: '@velaros-ai/model', version: '0.4.11' })
    )

    assert.throws(
      () => assertInstalledVelarosPackageVersions(desktopRoot),
      /packages[\\/]ipc \/ @velaros-ai\/model：声明 \^0\.4\.12，当前 0\.4\.11/
    )
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('linked workspace packages are watched outside node_modules and become ready atomically', async () => {
  const root = await mkdtemp(join(tmpdir(), 'velaros-linked-packages-'))
  const packageRoot = resolve(root, 'platform/browser')
  const logicalRoot = resolve(root, 'desktop/node_modules/@velaros-ai/browser')
  try {
    await mkdir(resolve(packageRoot, 'dist'), { recursive: true })
    await mkdir(resolve(logicalRoot, '..'), { recursive: true })
    await writeFile(
      resolve(root, 'desktop/package.json'),
      JSON.stringify({ dependencies: { '@velaros-ai/browser': '0.2.6' } })
    )
    await writeFile(
      resolve(packageRoot, 'package.json'),
      JSON.stringify({
        name: '@velaros-ai/browser',
        exports: {
          './core': {
            types: './dist/core/index.d.ts',
            import: './dist/core/index.js',
          },
        },
      })
    )
    await symlink(packageRoot, logicalRoot, 'dir')

    const [entry] = listLinkedVelarosPackageRoots(resolve(root, 'desktop'))
    assert.equal(entry.name, '@velaros-ai/browser')
    assert.equal(
      isLinkedPackageDistPath(resolve(entry.realRoot, 'dist/core/index.js'), [entry]),
      true
    )
    assert.equal(linkedPackageExportsReady(entry), false)

    await mkdir(resolve(packageRoot, 'dist/core'), { recursive: true })
    await writeFile(resolve(packageRoot, 'dist/core/index.js'), 'export {}\n')
    await writeFile(resolve(packageRoot, 'dist/core/index.d.ts'), 'export {}\n')
    assert.equal(linkedPackageExportsReady(entry), true)
    let yielded = false
    const pendingFingerprint = linkedPackageDistFingerprint(entry)
    setImmediate(() => {
      yielded = true
    })
    const completeFingerprint = await pendingFingerprint
    assert.equal(yielded, true, '读取依赖字节时必须释放启动器事件循环')
    assert.match(completeFingerprint, /^[a-f0-9]{64}$/)

    await writeFile(resolve(packageRoot, 'dist/core/extra.js'), 'export const value = 1\n')
    assert.notEqual(await linkedPackageDistFingerprint(entry), completeFingerprint)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('copied Platform package changes invalidate the renderer dependency fingerprint', async () => {
  const root = await mkdtemp(join(tmpdir(), 'velaros-installed-packages-'))
  const desktopRoot = resolve(root, 'desktop')
  const packageRoot = resolve(desktopRoot, 'node_modules/@velaros-ai/ui')
  try {
    await mkdir(resolve(packageRoot, 'dist'), { recursive: true })
    await writeFile(
      resolve(desktopRoot, 'package.json'),
      JSON.stringify({ dependencies: { '@velaros-ai/ui': '0.2.24' } })
    )
    await writeFile(
      resolve(packageRoot, 'package.json'),
      JSON.stringify({
        name: '@velaros-ai/ui',
        version: '0.2.24',
        exports: { '.': './dist/index.js' },
      })
    )
    await writeFile(resolve(packageRoot, 'dist/index.js'), 'export const version = 1\n')
    const unchangedTimestamp = new Date('2026-01-01T00:00:00.000Z')
    await utimes(resolve(packageRoot, 'dist/index.js'), unchangedTimestamp, unchangedTimestamp)

    const before = await installedVelarosPackageDistFingerprint(desktopRoot)
    const touchedTimestamp = new Date('2026-01-02T00:00:00.000Z')
    await utimes(resolve(packageRoot, 'dist/index.js'), touchedTimestamp, touchedTimestamp)
    assert.equal(
      await installedVelarosPackageDistFingerprint(desktopRoot),
      before,
      '仅时间戳变化不能清空依赖缓存'
    )
    await writeFile(resolve(packageRoot, 'dist/index.js'), 'export const version = 2\n')
    await utimes(resolve(packageRoot, 'dist/index.js'), unchangedTimestamp, unchangedTimestamp)
    const after = await installedVelarosPackageDistFingerprint(desktopRoot)

    assert.notEqual(after, before)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('development startup checks versions in fixed GitHub release archive URLs', async () => {
  const root = await mkdtemp(join(tmpdir(), 'velaros-release-url-'))
  const packageRoot = resolve(root, 'node_modules/@velaros-ai/velaros')
  try {
    await mkdir(packageRoot, { recursive: true })
    await writeFile(
      resolve(root, 'package.json'),
      JSON.stringify({
        dependencies: {
          '@velaros-ai/velaros':
            'https://github.com/VelarOS-AI/VelarOS-Platform/releases/download/v0.6.103/velaros-ai-velaros-0.6.30.tgz',
        },
      })
    )
    await writeFile(
      resolve(packageRoot, 'package.json'),
      JSON.stringify({ name: '@velaros-ai/velaros', version: '0.6.30' })
    )
    assert.doesNotThrow(() => assertInstalledVelarosPackageVersions(root))
    await writeFile(
      resolve(packageRoot, 'package.json'),
      JSON.stringify({ name: '@velaros-ai/velaros', version: '0.6.29' })
    )
    assert.throws(() => assertInstalledVelarosPackageVersions(root), /Platform 依赖没有同步/u)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

for (const id of ['host-runtime', 'host-build', 'engineering'])
  test(
    id + ' startup requires its installed version in both the release tag and archive',
    async (t) => {
      const root = await mkdtemp(join(tmpdir(), 'desktop-host-version-'))
      t.after(() => rm(root, { recursive: true, force: true }))
      const name = '@velaros-ai/' + id
      const moduleRoot = join(root, 'node_modules', name)
      await mkdir(moduleRoot, { recursive: true })
      await writeFile(join(moduleRoot, 'package.json'), JSON.stringify({ name, version: '1.0.1' }))
      if (id !== 'host-runtime') {
        const entry = { name, realRoot: moduleRoot }
        await mkdir(join(moduleRoot, 'lib'))
        if (id === 'engineering') {
          await mkdir(join(moduleRoot, 'dist'))
          await mkdir(join(moduleRoot, 'bin'))
        }
        await writeFile(
          join(moduleRoot, 'package.json'),
          JSON.stringify({
            name,
            version: '1.0.1',
            exports: { './consumer': './lib/consumer.mjs' },
          })
        )
        assert.equal(linkedPackageExportsReady(entry), false)
        await writeFile(join(moduleRoot, 'lib/consumer.mjs'), 'export {}')
        assert.equal(linkedPackageExportsReady(entry), true)
        const before = await linkedPackageDistFingerprint(entry)
        assert.ok(before)
        if (id === 'engineering') {
          await writeFile(join(moduleRoot, 'dist/index.js'), 'export {}')
          assert.notEqual(await linkedPackageDistFingerprint(entry), before)
        }
      }
      const declare = (tag, version) =>
        writeFile(
          join(root, 'package.json'),
          JSON.stringify({
            devDependencies: {
              [name]:
                'https://github.com/VelarOS-AI/VelarOS-Platform/releases/download/' +
                encodeURIComponent(tag) +
                '/velaros-ai-' +
                id +
                '-' +
                version +
                '.tgz',
            },
          })
        )
      await declare(id + '@1.0.1', '1.0.1')
      assert.doesNotThrow(() => assertInstalledVelarosPackageVersions(root))
      for (const [tag, version] of [
        ['v1.0.1', '1.0.1'],
        [id + '@1.0.0', '1.0.1'],
        [id + '@1.0.1', '1.0.0'],
      ]) {
        await declare(tag, version)
        assert.throws(() => assertInstalledVelarosPackageVersions(root), new RegExp(id, 'u'))
      }
    }
  )
