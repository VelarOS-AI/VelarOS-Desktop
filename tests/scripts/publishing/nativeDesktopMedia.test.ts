/// <reference types="bun-types/sqlite" />
import assert from 'node:assert/strict'
import { execFileSync, type ExecFileSyncOptions } from 'node:child_process'
import { mkdir, mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

import { Database } from 'bun:sqlite'
import { test } from 'bun:test'
import { JSON_SCHEMA, load } from 'js-yaml'

import { createSkillRegistry } from '@velaros-ai/capabilities/skills'
import { createExclusiveSqliteLock } from '@velaros-ai/velaros/core/utils/ExclusiveSqliteLock'
import { openStandardNodeRuntime } from '@main/infrastructure/StandardNodeRuntime'
import { openDesktopFeaturePreferences } from '@main/infrastructure/storage/DesktopFeatureProfile'
import { FeatureImport } from '@main/infrastructure/storage/FeatureImport'
import { featureStoragePaths } from '@main/infrastructure/storage/FeatureStoragePaths'
import { readRuntimeSeed, type RuntimeSeed } from '@main/infrastructure/storage/RuntimeSeed'
import {
  coreArtifactName,
  nativeArtifacts,
  releaseMetadataName,
} from '../../../scripts/build/desktopProfile.mjs'

const releaseDirectory = process.env.VELAROS_TEST_DESKTOP_MEDIA
const authorSkill = 'velaros-feature-development'
const authorPackage = '@velaros-ai/skill-feature-development'

async function unpackResources(archive: string, target: string): Promise<string> {
  await mkdir(target)
  const options: ExecFileSyncOptions = {
    cwd: target,
    stdio: ['ignore', 'ignore', 'inherit'],
    timeout: 180_000,
  }
  if (process.platform === 'linux') {
    execFileSync(archive, ['--appimage-extract'], options)
    return join(target, 'squashfs-root', 'resources')
  }
  const mac = process.platform === 'darwin'
  const member = mac ? 'VelarOS.app/Contents/Resources' : 'resources'
  const tar = mac ? '/usr/bin/tar' : join(process.env.SystemRoot!, 'System32', 'tar.exe')
  execFileSync(tar, mac ? ['-xf', archive, member] : ['-xf', archive], options)
  return join(target, member)
}

function registry(resources: string, data: string, nodeVersion: string) {
  const { root } = featureStoragePaths(data)
  return createSkillRegistry({
    directory: root,
    builtins: [join(resources, 'features', 'skills', authorSkill)],
    nodeVersion,
    lock: createExclusiveSqliteLock(() => new Database(join(root, 'lock.sqlite'))),
    installer: {
      async install() {
        throw new Error('The bundled author example must work offline')
      },
    },
  })
}

async function verifyUpgrade(
  full: string,
  core: string,
  data: string,
  profile: 'lite' | 'pro',
  seed: RuntimeSeed
) {
  const paths = featureStoragePaths(data)
  await mkdir(paths.root, { recursive: true })
  assert.deepEqual(JSON.parse(await readFile(join(full, 'desktop-profile.json'), 'utf8')), {
    profile,
  })
  assert.equal(openDesktopFeaturePreferences(data, full).profile, profile)
  const before = await openStandardNodeRuntime(full, data)
  assert(before.ready && (await before.canReuse(seed.id)))
  const identity = await stat(before.executable, { bigint: true })
  const packages = await stat(join(before.packagesDirectory!, 'manifest.json'), { bigint: true })

  const initial = registry(full, data, before.version)
  const author = (await initial.list()).find((item) => item.manifest.name === authorPackage)
  assert(author?.builtin, `Missing ${authorSkill} in ${profile}`)
  const signal = new AbortController().signal
  const sample = join(author.directory, 'assets', 'line-counter')
  const prepared = await new FeatureImport(paths.imports).prepare(sample, signal)
  const installed = await initial
    .install({ directory: prepared.directory }, signal)
    .finally(() => prepared.release())

  assert.equal(openDesktopFeaturePreferences(data, core).profile, profile)
  const after = await openStandardNodeRuntime(core, data)
  assert(after.ready && (await after.canReuse(seed.id)))
  if (process.platform === 'win32') {
    assert(before.usesEmbeddedNode && after.usesEmbeddedNode)
    assert.equal(after.executable, join(core, 'electron-node/node.exe'))
  } else {
    assert.equal(after.executable, before.executable)
    assert.equal((await stat(after.executable, { bigint: true })).ino, identity.ino)
  }
  assert.equal(
    (await stat(join(after.packagesDirectory!, 'manifest.json'), { bigint: true })).ino,
    packages.ino
  )
  assert.equal(basename(after.executable), process.platform === 'win32' ? 'node.exe' : 'node')
  const restored = await registry(core, data, after.version).list()
  assert(restored.some((item) => item.builtin && item.manifest.name === authorPackage))
  const example = restored.find((item) => item.manifest.name === installed.manifest.name)
  assert(example && example.generation === installed.generation)
  const provider = pathToFileURL(join(example.directory, 'provider.mjs')).href
  const probe = [
    'const {count} = await import(process.argv[1])',
    'console.log(JSON.stringify([process.platform, process.arch, process.versions.node, count({text: process.argv[2]})]))',
  ].join('\n')
  const options = { cwd: data, encoding: 'utf8' as const, timeout: 30_000 }
  const result = execFileSync(
    after.executable,
    ['--input-type=module', '-e', probe, provider, '第一行\r\n \r\n第二行\n'],
    options
  )
  assert.deepEqual(JSON.parse(result), [process.platform, process.arch, after.version, 2])
  assert.equal(
    execFileSync(after.executable, [after.npmCli, '--version'], options).trim(),
    seed.npm.version
  )
}

// 发行任务显式传入已打包的目录。每次只展开正在验收的完整介质，两个规格使用独立用户数据。
test.skipIf(!releaseDirectory)(
  'native Lite and Pro install the author example and reuse one shipped core; Pro installs its offline Features',
  async () => {
    const release = resolve(releaseDirectory!)
    const { version } = JSON.parse(
      await readFile(new URL('../../../package.json', import.meta.url), 'utf8')
    )
    const { platform, arch } = process
    const coreName = coreArtifactName(platform, arch, version)
    const work = await mkdtemp(join(tmpdir(), 'VelarOS 验收 '))
    try {
      const core = await unpackResources(join(release, coreName), join(work, 'core'))
      const seed = await readRuntimeSeed(core)
      assert(!(await readdir(core)).includes('runtime-seed.tar.gz'))
      const freshData = join(work, 'fresh')
      const fresh = openDesktopFeaturePreferences(freshData, core)
      assert.equal(fresh.profile, 'lite')
      assert.equal(fresh.hasInstallationProfile, false)
      await assert.rejects(stat(join(freshData, 'desktop-profile.json')), { code: 'ENOENT' })
      for (const profile of ['lite', 'pro'] as const) {
        const { installer, update, metadata } = nativeArtifacts(platform, arch, version, profile)
        const name = releaseMetadataName(metadata, version, profile, 'core')
        const bytes = await readFile(join(release, name), 'utf8')
        const { velarosCore } = load(bytes, { schema: JSON_SCHEMA }) as {
          velarosCore: { url: string; seedId: string; profile: string }
        }
        assert.equal(velarosCore.url, coreName)
        assert.equal(velarosCore.seedId, seed.id, `${name} must reference the shipped Node seed`)
        assert.equal(velarosCore.profile, profile)
        const installation = join(work, profile)
        await mkdir(installation)
        const full = await unpackResources(
          join(release, update ?? installer),
          join(installation, 'app')
        )
        assert.equal(
          (await readdir(join(full, 'features'))).includes('plugin-archives'),
          profile === 'pro'
        )
        await verifyUpgrade(full, core, join(installation, '用户 数据'), profile, seed)
        if (profile === 'pro') {
          execFileSync(
            process.execPath,
            ['test', './tests/scripts/build/officialPluginInstall.test.ts'],
            {
              env: { ...process.env, VELAROS_TEST_PLUGIN_RESOURCES: full },
              stdio: 'inherit',
            }
          )
        }
        await rm(installation, { recursive: true, force: true })
      }
    } finally {
      await rm(work, { recursive: true, force: true })
    }
  },
  20 * 60_000
)
