import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { mkdir, mkdtemp, readFile, readdir, rename, rm, stat } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import yaml from 'js-yaml'

import {
  localMacConfig,
  verifyLocalMacSignature,
} from '../../../scripts/build/localMacArtifacts.mjs'
import { verifyMacLaunch } from '../../../scripts/build/verifyMacLaunch.mjs'

const root = resolve(import.meta.dirname, '../../..')
const exec = promisify(execFile)
const readJson = async (path) => JSON.parse(await readFile(path, 'utf8'))
const officialIds = ['browser', 'computeruse', 'office']

test('local macOS output and signing are separate from the Developer ID release', async () => {
  const base = yaml.load(await readFile(join(root, 'electron-builder.yml'), 'utf8'))
  for (const edition of ['Lite', 'Pro', 'Core']) {
    const config = localMacConfig(base, 'artifacts/local-mac/example', edition, true)
    assert.equal(config.directories.output, `artifacts/local-mac/example/${edition.toLowerCase()}`)
    assert.equal(config.appId, base.appId)
    assert.equal(config.afterPack, base.afterPack)
    assert.deepEqual(config.electronFuses, base.electronFuses)
    assert.equal(config.mac.forceCodeSigning, true)
    assert.equal(config.mac.hardenedRuntime, true)
    assert.equal(config.mac.identity, '-')
    assert.equal(config.mac.notarize, false)
    assert.deepEqual(config.mac.target, edition === 'Core' ? ['zip'] : ['zip', 'dmg'])
    assert.match(config.mac.artifactName, /-local-adhoc\./u)
    assert.notEqual(config.afterSign, base.afterSign)
  }
  assert.equal(base.mac.identity, 'zhenglian zhang (BQLV66VD9C)')
  assert.equal(base.mac.forceCodeSigning, true)
  assert.equal(base.mac.notarize, true)
  assert.match(base.mac.provisioningProfile, /VelarOS_Developer_ID\.provisionprofile$/u)
  assert.equal(base.afterSign, './scripts/build/releaseSecurity.mjs')
})

// 完整启动烟测会主动退出。Pro 在正常模式运行到五个预置包全部持久化，再检验 core 升级。
async function preparePro(app, installationRoot, state) {
  const child = spawn(
    join(app, 'Contents/MacOS/VelarOS'),
    [`--user-data-dir=${join(installationRoot, 'user-data')}`],
    {
      cwd: '/',
      env: {
        ...process.env,
        VELAROS_DATA_ROOT: join(installationRoot, 'data'),
        VELAROS_SHARED_DATA_ROOT: join(installationRoot, 'shared-data'),
        VELAR_HOOKS_PORT: '0',
      },
      stdio: 'ignore',
    }
  )
  const closed = new Promise((resolveExit, reject) => {
    child.once('error', reject)
    child.once('close', (code, signal) => resolveExit({ code, signal }))
  })
  try {
    const deadline = Date.now() + 180_000
    while ((await readJson(state)).seeded.length < officialIds.length) {
      assert.equal(child.exitCode, null, 'Pro 首装准备期间提前退出')
      assert(Date.now() < deadline, 'Pro 离线准备超时')
      await delay(500)
    }
    assert.deepEqual((await readJson(state)).seeded.sort(), officialIds)
  } finally {
    child.kill('SIGTERM')
    const stop = setTimeout(() => child.kill('SIGKILL'), 15_000)
    try {
      assert.deepEqual(await closed, { code: 0, signal: null })
    } finally {
      clearTimeout(stop)
    }
  }
}

async function withInstalledApp(source, installed, check) {
  await rename(source, installed)
  try {
    await check()
  } finally {
    await rename(installed, source)
  }
}

async function checkDiskImage(image, mount, app) {
  await mkdir(mount)
  await exec('/usr/bin/hdiutil', ['verify', '-quiet', image])
  await exec('/usr/bin/hdiutil', [
    'attach',
    '-readonly',
    '-nobrowse',
    '-noautoopen',
    '-mountpoint',
    mount,
    image,
  ])
  try {
    const mounted = join(mount, 'VelarOS.app')
    await verifyLocalMacSignature(mounted)
    const signingHash = async (path) =>
      (await exec('/usr/bin/codesign', ['-dv', '--verbose=4', path])).stderr.match(
        /^CDHash=(\w+)$/mu
      )?.[1]
    const hash = await signingHash(app)
    assert(hash)
    assert.equal(await signingHash(mounted), hash)
  } finally {
    await exec('/usr/bin/hdiutil', ['detach', mount])
  }
}

const output = process.env.VELAROS_TEST_MAC_ARTIFACTS
test('native MacUpdater downloads and checks every application ZIP from its builder metadata', {
  skip: !output || process.platform !== 'darwin',
}, async (t) => {
  const work = await mkdtemp(join(root, 'build/cache/native-mac-download-'))
  t.after(() => rm(work, { recursive: true, force: true }))
  const electron = createRequire(import.meta.url)('electron')
  const fixture = join(import.meta.dirname, 'fixtures/macUpdateDownload')
  for (const edition of ['lite', 'pro', 'core']) {
    const { stdout } = await exec(
      electron,
      [
        `--user-data-dir=${join(work, edition, 'user-data')}`,
        fixture,
        join(output, edition),
        join(work, edition, 'cache'),
      ],
      { timeout: 90_000 }
    )
    assert.match(stdout, /MacUpdater verified VelarOS-.+-local-adhoc\.zip \d+ B/u)
    t.diagnostic(stdout.trim())
  }
})

test('ZIP launch, same-path shared core restarts, missing seed recovery and DMG identity', {
  skip: !output || process.platform !== 'darwin',
}, async (t) => {
  const work = await mkdtemp(join(root, 'build/cache/verify-local-mac-'))
  t.after(() => rm(work, { recursive: true, force: true }))
  const apps = new Map()
  const seeds = new Set()
  for (const edition of ['lite', 'pro', 'core']) {
    const directory = join(output, edition)
    const names = await readdir(directory)
    const zips = names.filter((name) => name.endsWith('-local-adhoc.zip'))
    assert.equal(zips.length, 1)
    const extracted = join(work, edition)
    await mkdir(extracted)
    await exec('/usr/bin/ditto', ['-x', '-k', join(directory, zips[0]), extracted])
    const app = join(extracted, 'VelarOS.app')
    apps.set(edition, app)
    await verifyLocalMacSignature(app)
    const resources = join(app, 'Contents/Resources')
    const seed = await readJson(join(resources, 'runtime-seed.json'))
    seeds.add(seed.id)
    const files = await readdir(resources)
    assert(files.includes('app-update.yml'))
    assert.equal(files.includes('runtime-seed.tar.gz'), edition !== 'core')
    const features = join(resources, 'features')
    assert.deepEqual(
      (await readdir(features)).sort(),
      edition === 'pro' ? ['plugin-archives', 'plugins', 'skills'] : ['plugins', 'skills']
    )
    assert.deepEqual(
      (await readdir(join(features, 'plugins'))).sort(),
      [...officialIds, 'markitdown'].sort()
    )
    for (const skill of ['scheduled-tasks', 'velaros-feature-development'])
      assert((await stat(join(features, 'skills', skill, 'SKILL.md'))).size > 0)
    if (edition === 'core') {
      assert.deepEqual(await readJson(join(resources, 'desktop-core.json')), { schemaVersion: 1 })
      assert(!files.includes('desktop-profile.json'))
    } else {
      assert.deepEqual(await readJson(join(resources, 'desktop-profile.json')), {
        profile: edition,
      })
      const image = names.find((name) => name.endsWith('-local-adhoc.dmg'))
      if (image) await checkDiskImage(join(directory, image), join(work, `mount-${edition}`), app)
    }
    t.diagnostic(`${zips[0]} ${(await stat(join(directory, zips[0]))).size} B`)
  }
  assert.equal(seeds.size, 1)
  for (const profile of ['lite', 'pro']) {
    const installationRoot = join(work, `installation-${profile}`)
    await mkdir(installationRoot)
    const app = join(installationRoot, 'VelarOS.app')
    const data = join(installationRoot, 'data')
    const features = join(data, 'features')
    const state = join(features, 'activation.json')
    const full = apps.get(profile)
    const seed = await readJson(join(full, 'Contents/Resources/runtime-seed.json'))
    const generation = join(data, 'electron-runtime-seeds', seed.id)
    const node = join(app, 'Contents/Resources/electron-node/node')
    const npm = join(generation, seed.npm.path)
    const launch = () => verifyMacLaunch(app, { installationRoot })
    await withInstalledApp(full, app, async () => {
      await launch()
      assert.equal((await readJson(join(data, 'desktop-profile.json'))).profile, profile)
      if (profile === 'pro') {
        await preparePro(app, installationRoot, state)
        const { skills } = await readJson(join(features, 'index.json'))
        assert.deepEqual(
          skills.map(({ manifest }) => manifest.name).sort(),
          officialIds.map((id) => `@velaros-ai/skill-${id}`)
        )
        for (const { generation, directory, manifest } of skills) {
          assert.equal(directory, join(features, 'packages', generation, 'package'))
          assert.equal((await readJson(join(directory, 'package.json'))).version, manifest.version)
        }
      }
    })
    const preferences = await readFile(state)
    const inode = async (file) => (await stat(file, { bigint: true })).ino
    const original = await inode(npm)
    await withInstalledApp(apps.get('core'), app, async () => {
      await launch()
      await launch()
      assert.equal(await inode(npm), original)
      assert.equal(
        (await exec(node, ['--version'])).stdout.trim(),
        `v${(await readJson(join(app, 'Contents/Resources/electron-node/runtime.json'))).node}`
      )
      assert.equal((await exec(node, [npm, '--version'])).stdout.trim(), seed.npm.version)
      await rm(npm)
      await launch()
      await assert.rejects(stat(npm), { code: 'ENOENT' })
      assert.deepEqual(await readFile(state), preferences)
    })
    await withInstalledApp(full, app, async () => {
      await launch()
      assert.equal((await exec(node, [npm, '--version'])).stdout.trim(), seed.npm.version)
      assert.deepEqual(await readFile(state), preferences)
    })
  }
})
