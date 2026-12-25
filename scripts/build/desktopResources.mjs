// 用途：准备和核验 Lite/Pro 的首装与核心更新资源，运行环境身份只取决于平台和实际组件。
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import {
  copyFile,
  cp,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { c as archive, x as extract } from 'tar'
import { canonicalJson } from '../publishing/canonicalJson.mjs'
import { assertBilingualFeature } from '../../packages/ipc/src/vendor/feature-contract/manifest-v2.mjs'
import { desktopProfile } from './desktopProfile.mjs'
import { assertNodeRuntimePackages, prepareNodeRuntimePackages } from './nodeRuntimePackages.mjs'
import { verifyWindowsNativeNpm } from './windowsElectronNodeLauncher.mjs'
import {
  assertPackagedSkill,
  builtinSkills,
  nativeTarget,
  officialPlugin,
  pluginIds,
  writePluginMetadata,
} from './officialPlugins.mjs'
import { buildPluginArtifacts, fileSha256 } from './packagePluginArtifacts.mjs'

const indexName = `manifest-${nativeTarget}.json`
const readJson = async (file) => JSON.parse(await readFile(file, 'utf8'))
const writeJson = async (file, value) => writeFile(file, JSON.stringify(value, null, 2) + '\n')

export function nodeSeedLocation(platform = process.platform, arch = process.arch) {
  const os = platform === 'win32' ? 'win' : platform
  const pkg =
    platform === 'darwin' && arch === 'arm64' ? 'node-bin-darwin-arm64' : `node-${os}-${arch}`
  const binary = platform === 'win32' ? 'node.exe' : 'node'
  return { pkg, path: `app.asar.unpacked/node_modules/${pkg}/bin/${binary}` }
}

async function seedDescriptor(repository, packagesDirectory) {
  const { pkg, path } = nodeSeedLocation()
  const packages = await readJson(join(packagesDirectory, 'manifest.json'))
  const { version } = await readJson(join(repository, 'node_modules', pkg, 'package.json'))
  const required = (await readJson(join(repository, 'package.json'))).optionalDependencies[pkg]
  assert.equal(version, required, `运行时 Node 与固定版本不一致：${pkg}`)
  const seed = {
    schemaVersion: 1,
    target: nativeTarget,
    node: {
      version,
      path,
      sourceSha256: await fileSha256(join(repository, path.slice('app.asar.unpacked/'.length))),
    },
    npm: { version: packages.installers.npm, path: 'node-runtime/node_modules/npm/bin/npm-cli.js' },
    packages: {
      path: 'node-runtime',
      manifestSha256: await fileSha256(join(packagesDirectory, 'manifest.json')),
    },
  }
  return { ...seed, id: createHash('sha256').update(canonicalJson(seed)).digest('hex') }
}

export async function prepareDesktopResources(
  repository,
  stage,
  profile,
  { core = false, buildPlugins = buildPluginArtifacts, nodePackages, signMacFeatures = false } = {}
) {
  if (core) await writeJson(join(stage, 'desktop-core.json'), { schemaVersion: 1 })
  else await writeJson(join(stage, 'desktop-profile.json'), { profile: desktopProfile(profile) })
  await copyFile(
    join(repository, 'resources/office-utility.cjs'),
    join(stage, 'office-utility.cjs')
  )
  const features = join(stage, 'features')
  for (const name of builtinSkills) {
    assertBilingualFeature(
      await readJson(join(repository, 'resources/skills', name, 'feature.json'))
    )
    await cp(join(repository, 'resources/skills', name), join(features, 'skills', name), {
      recursive: true,
    })
  }
  for (const id of pluginIds)
    await writePluginMetadata(
      join(features, 'plugins', id),
      (await officialPlugin(repository, id)).manifest
    )
  const work = await mkdtemp(join(stage, '.seed-'))
  let seed
  try {
    const packages = join(work, 'node-runtime')
    if (nodePackages) await cp(nodePackages, packages, { recursive: true })
    else await prepareNodeRuntimePackages(repository, packages)
    seed = await seedDescriptor(repository, packages)
    if (!core) {
      const entries = [seed.packages.path]
      // Windows 复用 Electron Node，种子只交付 npm 和默认包。
      if (process.platform !== 'win32') {
        const binary = join(work, seed.node.path)
        await mkdir(dirname(binary), { recursive: true })
        await copyFile(join(repository, seed.node.path.slice('app.asar.unpacked/'.length)), binary)
        entries.unshift(seed.node.path)
      }
      await archive(
        {
          cwd: work,
          file: join(stage, 'runtime-seed.tar.gz'),
          gzip: true,
          portable: true,
          noMtime: true,
        },
        entries
      )
    }
    await writeJson(join(stage, 'runtime-seed.json'), seed)
  } finally {
    await rm(work, { recursive: true, force: true })
  }
  if (!core && profile === 'pro') {
    const { plugins } = await buildPlugins(repository, { signMac: signMacFeatures })
    const destination = join(features, 'plugin-archives')
    await mkdir(destination)
    for (const id of pluginIds) {
      const { file } = plugins[id].platforms[nativeTarget]
      await cp(join(repository, 'artifacts/plugins', file), join(destination, file))
    }
    await writeJson(join(destination, indexName), { plugins })
  }
  return seed
}

export async function assertDesktopResources(
  resources,
  repository,
  profile,
  { core = false, expectedSeedId } = {}
) {
  const top = await readdir(resources)
  assert(top.includes('office-utility.cjs'), '缺少 Office 子进程入口')
  if (core) {
    assert(!top.includes('desktop-profile.json'), '共享核心包不得覆盖已安装规格')
    assert.deepEqual(await readJson(join(resources, 'desktop-core.json')), { schemaVersion: 1 })
  } else {
    assert(!top.includes('desktop-core.json'), '首装介质不应包含核心包标记')
    assert.deepEqual(await readJson(join(resources, 'desktop-profile.json')), {
      profile: desktopProfile(profile),
    })
  }
  for (const name of ['python-runtime', 'computer-use', 'skills', 'plugins', 'plugin-archives'])
    assert.ok(!top.includes(name), `打包混入独立运行资源：${name}`)
  assert(!top.includes('node-runtime'))
  assert.equal(top.includes('runtime-seed.tar.gz'), !core, 'Node/npm 种子交付方式不符')
  const features = join(resources, 'features')
  const archives = profile === 'pro' && !core
  assert.deepEqual(
    (await readdir(features)).sort(),
    archives ? ['plugin-archives', 'plugins', 'skills'] : ['plugins', 'skills'],
    'Feature 资源目录与打包规格不符'
  )
  assert.deepEqual((await readdir(join(features, 'skills'))).sort(), [...builtinSkills].sort())
  for (const name of builtinSkills)
    await assertPackagedSkill(
      features,
      `skills/${name}`,
      join(repository, 'resources/skills', name)
    )
  assert.deepEqual((await readdir(join(features, 'plugins'))).sort(), [...pluginIds].sort())
  const directory = join(features, 'plugin-archives')
  const catalog = archives ? (await readJson(join(directory, indexName))).plugins : null
  const expected = [indexName]
  for (const id of pluginIds) {
    const { manifest } = await officialPlugin(repository, id)
    const metadata = join(features, 'plugins', id)
    assert.deepEqual(await readJson(join(metadata, 'plugin.json')), manifest)
    assert.deepEqual(await readdir(metadata), ['plugin.json'])
    if (!archives) continue
    const file = `${id}-${nativeTarget}-${manifest.version}.tar.gz`
    const path = join(directory, file)
    expected.push(file)
    assert.deepEqual(
      catalog[id],
      {
        version: manifest.version,
        platforms: {
          [nativeTarget]: {
            file,
            size: (await stat(path)).size,
            sha256: await fileSha256(path),
          },
        },
      },
      `离线插件与订阅清单不匹配：${id}`
    )
  }
  if (archives) {
    assert.deepEqual(Object.keys(catalog).sort(), [...pluginIds].sort())
    assert.deepEqual((await readdir(directory)).sort(), expected.sort())
    assert.deepEqual(
      catalog,
      (await readJson(join(repository, 'artifacts/plugins', indexName))).plugins
    )
  }
  const { id, ...seed } = await readJson(join(resources, 'runtime-seed.json'))
  assert.equal(seed.target, nativeTarget)
  assert.equal(id, createHash('sha256').update(canonicalJson(seed)).digest('hex'))
  assert.equal(id, expectedSeedId, '交付的 seed 与本次构建准备的代次不同')
  if (!core) {
    const work = await mkdtemp(join(tmpdir(), 'velaros-seed-gate-'))
    try {
      await extract({ file: join(resources, 'runtime-seed.tar.gz'), cwd: work, strict: true })
      const windows = process.platform === 'win32'
      if (windows)
        assert.deepEqual(await readdir(work), [seed.packages.path], 'Windows 种子重复携带 Node')
      const executable = windows
        ? join(resources, 'electron-node/node.exe')
        : join(work, seed.node.path)
      if (!windows) assert.equal(await fileSha256(executable), seed.node.sourceSha256)
      assert.deepEqual(
        { ...seed, id },
        await seedDescriptor(repository, join(work, 'node-runtime'))
      )
      await assertNodeRuntimePackages(join(work, 'node-runtime'), executable)
      if (windows) await verifyWindowsNativeNpm(executable, join(work, seed.npm.path))
    } finally {
      await rm(work, { recursive: true, force: true })
    }
  }
}
