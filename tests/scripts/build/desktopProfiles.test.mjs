import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import yaml from 'js-yaml'
import JSZip from 'jszip'
import {
  coreArtifactName,
  coreBuilderConfig,
  nativeArtifacts,
  releaseFiles,
  releaseMetadataName,
} from '../../../scripts/build/desktopProfile.mjs'
import { finalizeCoreUpdate } from '../../../scripts/build/finalizeCoreUpdate.mjs'
import { officeDependencyGraph } from '../../../scripts/build/officeDependencyGraph.mjs'
import {
  assertOfficialFeature,
  builtinSkills,
  officialPlugin,
  pluginIds,
} from '../../../scripts/build/officialPlugins.mjs'
import { buildPluginArtifact } from '../../../scripts/build/packagePluginArtifacts.mjs'
import { desktopBuildPlan } from '../../../scripts/build/runElectronBuilder.mjs'
import { windowsElectronNodeBuilderConfig } from '../../../scripts/build/windowsElectronNodeLauncher.mjs'
import { getFullRootScriptCommand } from '../../../scripts/package-scripts/full-root-scripts.mjs'
import { buildSoftwarePlan } from '../../../scripts/publishing/publishReleaseCandidates.mjs'
const root = resolve(import.meta.dirname, '../../..')
const config = yaml.load(await readFile(join(root, 'electron-builder.yml'), 'utf8'))

test('both editions keep the product, executable and installation identity on all native targets', () => {
  assert.equal(config.productName, 'VelarOS')
  assert.equal(config.appId, 'com.velaros.desktop')
  assert.equal(config.mac.executableName, 'VelarOS')
  assert.equal(config.win.executableName, 'VelarOS')
  assert.equal(config.linux.executableName, 'velaros-desktop')
  assert.equal(config.nsis.shortcutName, 'VelarOS')
  assert.equal(config.nsis.uninstallDisplayName, 'VelarOS ${version}')
  assert.equal(config.dmg.title, '${productName}')
  for (const [platform, key, arch] of [
    ['darwin', 'mac', 'arm64'],
    ['win32', 'win', 'x64'],
    ['linux', 'linux', 'x64'],
  ]) {
    const core = coreBuilderConfig(config, platform)
    assert.equal(core.directories.output, 'artifacts/core')
    for (const profile of ['lite', 'pro']) {
      const version = '1.2.3'
      const names = nativeArtifacts(platform, arch, version, profile)
      const expand = (s, ext) =>
        s
          .replace('${env.VELAROS_DESKTOP_EDITION}', profile === 'lite' ? 'Lite' : 'Pro')
          .replace('${version}', version)
          .replace('${arch}', platform === 'linux' ? 'x86_64' : arch)
          .replace('${ext}', ext)
      const installerTemplate =
        platform === 'darwin' ? config.dmg : platform === 'win32' ? config.nsis : config.linux
      assert.equal(
        expand(installerTemplate.artifactName, names.installer.split('.').at(-1)),
        names.installer
      )
      assert.equal(core.appId, config.appId)
      assert.equal(core.productName, config.productName)
      assert.equal(core[key].executableName, config[key].executableName)
      assert.equal(core.afterSign, config.afterSign)
      assert.equal(core.mac.forceCodeSigning, true)
      assert.equal(
        expand(core[key].artifactName, platform === 'linux' ? 'AppImage' : 'zip'),
        coreArtifactName(platform, arch, version)
      )
      assert.equal(core[key].target.length, 1)
      assert(
        !releaseFiles(platform, arch, version, profile, 'release').includes(
          coreArtifactName(platform, arch, version)
        )
      )
    }
  }
})

test('each native paired command compiles once and selects two complete builds plus one core by default', () => {
  for (const [platform, target] of [
    ['darwin', 'mac'],
    ['win32', 'win'],
    ['linux', 'linux'],
  ]) {
    const command = getFullRootScriptCommand(`package:${target}:both`)
    assert.equal(command, `${getFullRootScriptCommand(`package:${target}`)} --both`)
    assert.equal(command.match(/electron-vite build/gu)?.length, 1)
    const args = command.split('runElectronBuilder.mjs ')[1].split(' ')
    const paired = { target: `--${target}`, profiles: ['lite', 'pro'], includeCore: true }
    assert.deepEqual(desktopBuildPlan(args, platform, {}), paired)
    assert.deepEqual(desktopBuildPlan(args, platform, { VELAROS_DESKTOP_UPDATES: 'core' }), paired)
    assert.deepEqual(desktopBuildPlan(args, platform, { VELAROS_DESKTOP_UPDATES: 'release' }), {
      ...paired,
      includeCore: false,
    })
    assert.throws(() => desktopBuildPlan([...args, '--core'], platform, {}))
    assert.throws(() => desktopBuildPlan([...args, '--both'], platform, {}))
    assert.throws(() =>
      desktopBuildPlan(
        args.map((arg) => (arg === 'never' ? 'always' : arg)),
        platform,
        {}
      )
    )
    assert.throws(() => desktopBuildPlan(args, platform, { VELAROS_DESKTOP_UPDATES: 'invalid' }))
    const single = args.filter((arg) => arg !== '--both')
    assert.deepEqual(desktopBuildPlan(single, platform, { VELAROS_DESKTOP_PROFILE: 'lite' }), {
      ...paired,
      profiles: ['lite'],
      includeCore: false,
    })
    assert.deepEqual(desktopBuildPlan([...single, '--core'], platform, {}), {
      ...paired,
      profiles: [],
    })
  }
  assert.equal(getFullRootScriptCommand('package:dir:both'), null)
  assert.throws(() => desktopBuildPlan(['--dir', '--publish', 'never', '--both'], 'darwin', {}))
})

test('installed public Skill metadata and original skill descriptors agree', async () => {
  for (const name of builtinSkills) {
    const feature = JSON.parse(
      await readFile(join(root, 'resources/skills', name, 'feature.json'), 'utf8')
    )
    assertOfficialFeature(feature)
    assert.throws(() => assertOfficialFeature({ ...feature, category: undefined }), /category/)
  }
  for (const id of pluginIds) {
    const plugin = await officialPlugin(root, id)
    const local = JSON.parse(
      await readFile(join(root, 'resources/plugins', id, 'plugin.json'), 'utf8')
    )
    assert.deepEqual(plugin.manifest, local)
    assert.equal(local.defaultLocale, 'zh-CN')
    for (const locale of [local, local.translations['en-US']]) {
      assert.ok(locale.name.trim())
      assert.ok(locale.description.trim())
    }
    assert.equal(
      JSON.parse(await readFile(join(plugin.skill, 'package.json'), 'utf8')).description,
      local.description
    )
  }
})

test('reuses the exact catalog archive after a formatting-only change to the source Skill manifest', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'velaros-skill-metadata-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const { manifest, skill } = await officialPlugin(root, 'browser')
  const source = join(directory, 'source')
  await mkdir(source)
  const pkg = JSON.parse(await readFile(join(skill, 'package.json'), 'utf8'))
  const metadata = join(source, 'package.json')
  await writeFile(metadata, JSON.stringify(pkg))
  const feature = join(source, 'feature.json')
  await writeFile(feature, JSON.stringify({ translations: manifest.translations }))
  await writeFile(join(source, 'SKILL.md'), await readFile(join(skill, 'SKILL.md')))
  const plugin = { manifest, skill: source }
  const build = (existing) => buildPluginArtifact(root, directory, plugin, existing)
  const first = await build()
  const entry = {
    version: manifest.version,
    platforms: { [`${process.platform}-${process.arch}`]: first },
  }
  await writeFile(metadata, JSON.stringify(pkg, null, 2) + '\n')
  assert.deepEqual(await build(entry), first)
  // 即使旧索引与归档的哈希一致，同版本的翻译变化仍须重新构建未发布归档。
  const changed = structuredClone(plugin)
  changed.manifest.translations['en-US'].name += ' (updated)'
  await assert.rejects(buildPluginArtifact(root, directory, changed, entry), assert.AssertionError)
  await writeFile(feature, JSON.stringify({ translations: changed.manifest.translations }))
  await assert.rejects(build(entry), /skills\/browser\/feature\.json/u)
  await writeFile(feature, JSON.stringify({ translations: manifest.translations }, null, 2))
  await writeFile(metadata, JSON.stringify({ ...pkg, description: 'changed' }))
  await assert.rejects(build(entry), /skills\/browser\/package\.json/u)
})

test('the real builder matcher retains shared runtime dependencies and excludes the independent Node from Windows media', async () => {
  const req = createRequire(import.meta.url)
  const { getNodeModuleFileMatcher } = req('app-builder-lib/out/fileMatcher.js')
  const matcher = getNodeModuleFileMatcher(
    root,
    join(root, 'artifacts/desktop'),
    (v) => v,
    {},
    { config, debugLogger: { isEnabled: false } }
  ).createFilter()
  const info = await stat(join(root, 'package.json'))
  for (const [name, expected] of [
    ['exceljs/dist/es5/index.js', false],
    ['exceljs/dist/exceljs.min.js', false],
    ['docx/dist/index.iife.js', false],
    ['docx/dist/index.mjs', false],
    ['docx/dist/index.cjs', false],
    ['exceljs/lib/exceljs.nodejs.js', false],
    ['@velaros-ai/capabilities/node_modules/mammoth/lib/index.js', false],
    ['@velaros-ai/capabilities/office/vendor/pptxgenjs/pptxgen.es.js', false],
    ['@velaros-ai/capabilities/dist/office/impl/operations/OfficeDocumentOperations.js', false],
    ['@velaros-ai/capabilities/dist/office/impl/operations/OfficeMarkdownOperations.js', true],
    ...officeDependencyGraph(root).exclusive.map((name) => [`${name}/package.json`, false]),
    ...[...officeDependencyGraph(root).host].map((name) => [
      `${name}/package.json`,
      !name.startsWith('@vscode/ripgrep'),
    ]),
    ['node-bin-darwin-arm64/bin/node', false],
    ['node-linux-x64/bin/node', false],
    ['node-win-x64/bin/node.exe', true],
  ])
    assert.equal(matcher(join(root, 'node_modules', name), info), expected, name)
  for (const windows of [structuredClone(config), coreBuilderConfig(config, 'win32')]) {
    windowsElectronNodeBuilderConfig(windows)
    const windowsMatcher = getNodeModuleFileMatcher(
      root,
      join(root, 'artifacts/desktop'),
      (v) => v,
      {},
      { config: windows, debugLogger: { isEnabled: false } }
    ).createFilter()
    assert.equal(windowsMatcher(join(root, 'node_modules/node-win-x64/bin/node.exe'), info), false)
    assert.equal(windows.electronFuses.runAsNode, true)
    assert.equal(windows.electronFuses.enableNodeOptionsEnvironmentVariable, true)
    assert.equal(windows.electronFuses.enableNodeCliInspectArguments, false)
  }
  assert.equal(config.electronFuses.runAsNode, true)
})

test('pairs two complete fallback downloads with the same verified core and separate macOS attestations', async (t) => {
  const tmp = await mkdtemp(join(tmpdir(), 'velaros-core-plan-'))
  t.after(() => rm(tmp, { recursive: true, force: true }))
  const version = '1.2.3',
    platform = 'darwin',
    arch = 'arm64',
    seedId = 'a'.repeat(64)
  const base = join(tmp, 'full'),
    output = join(tmp, 'core')
  await mkdir(base)
  await mkdir(output)
  const fullBuilds = []
  const sha512 = (data) => createHash('sha512').update(data).digest('base64')
  const originals = new Map()
  for (const profile of ['lite', 'pro']) {
    const { installer, update, metadata } = nativeArtifacts(platform, arch, version, profile)
    for (const name of releaseFiles(platform, arch, version, profile, 'release'))
      await writeFile(join(base, name), name)
    const original = JSON.stringify({
      version,
      files: [update, installer].map((url) => ({
        url,
        size: Buffer.byteLength(url),
        sha512: sha512(url),
      })),
      path: update,
      sha512: sha512(update),
    })
    const meta = releaseMetadataName(metadata, version, profile)
    await writeFile(join(base, meta), original)
    originals.set(profile, original)
    const attestationsPath = join(tmp, `mac-${profile}-release-attestations.json`)
    await writeFile(
      attestationsPath,
      JSON.stringify({
        schemaVersion: 1,
        artifacts: {
          [meta]: {
            sha256: createHash('sha256').update(original).digest('hex'),
            signatureStatus: 'verified',
          },
        },
      })
    )
    fullBuilds.push({ profile, seedId, attestationsPath })
  }
  const core = coreArtifactName(platform, arch, version)
  const zip = new JSZip()
  const frameworkPath = 'Contents/Frameworks/Electron Framework'
  const framework = Buffer.concat([Buffer.alloc(65536, 1), Buffer.alloc(31, 2)])
  const sha256 = (value) => createHash('sha256').update(value).digest('hex')
  zip.file(`VelarOS.app/${frameworkPath}`, framework, { unixPermissions: '100644' })
  const coreZip = await zip.generateAsync({ type: 'nodebuffer', platform: 'UNIX' })
  await writeFile(join(output, core), coreZip)
  const verified = []
  const options = {
    output,
    releaseDirectory: base,
    version,
    platform,
    arch,
    seedId,
    fullBuilds,
    verifyMacZip: async (p) => {
      verified.push(p)
    },
  }
  const [lite, pro] = fullBuilds
  await assert.rejects(
    finalizeCoreUpdate({ ...options, fullBuilds: [lite, { ...pro, seedId: 'b'.repeat(64) }] }),
    /seed/
  )
  await assert.rejects(
    finalizeCoreUpdate({
      ...options,
      fullBuilds: [lite, { ...pro, attestationsPath: lite.attestationsPath }],
    }),
    /attestation/
  )
  assert.deepEqual(
    (await readdir(base)).filter((name) => name.includes('-Core-')),
    []
  )
  verified.length = 0
  await finalizeCoreUpdate(options)
  assert.deepEqual(verified, [join(output, core)])
  assert.deepEqual(await readFile(join(base, core)), coreZip)
  for (const { profile } of fullBuilds) {
    const { update, metadata } = nativeArtifacts(platform, arch, version, profile)
    const meta = releaseMetadataName(metadata, version, profile)
    const original = originals.get(profile)
    assert.equal(await readFile(join(base, meta), 'utf8'), original)
    const paired = releaseMetadataName(metadata, version, profile, 'core')
    const bytes = await readFile(join(base, paired))
    const { velarosCore, velarosCoreReuse, ...value } = yaml.load(bytes.toString())
    assert.equal(value.path, update)
    assert.deepEqual(value, JSON.parse(original))
    assert.deepEqual(velarosCore, {
      profile,
      seedId,
      url: core,
      size: coreZip.length,
      sha512: sha512(coreZip),
    })
    assert.equal(velarosCoreReuse.version, 2)
    assert.equal(velarosCoreReuse.entries.length, 1)
    const [entry] = velarosCoreReuse.entries
    const { start, ...record } = entry
    assert.deepEqual(record, {
      path: frameworkPath,
      size: framework.length,
      sourceSize: framework.length,
      method: 0,
      blocks: [sha256(framework.subarray(0, 65536)), sha256(framework.subarray(65536))],
    })
    assert.deepEqual(coreZip.subarray(start, start + entry.size), framework)
    const receipts = JSON.parse(
      await readFile(join(tmp, `mac-${profile}-release-attestations-core.json`), 'utf8')
    )
    assert.deepEqual(receipts.artifacts[core], {
      signatureStatus: 'notarized',
      sha256: sha256(coreZip),
    })
    assert.deepEqual(receipts.artifacts[paired], {
      signatureStatus: 'verified',
      sha256: createHash('sha256').update(bytes).digest('hex'),
    })
    assert(!receipts.artifacts[meta])
  }
  const plan = await buildSoftwarePlan({
    installersDirectory: base,
    version,
    channel: 'stable',
    paired: true,
    platformKey: `${platform}-${arch}`,
    mode: 'core',
  })
  const all = fullBuilds.flatMap(({ profile }) =>
    releaseFiles(platform, arch, version, profile, 'core')
  )
  assert.deepEqual(plan.artifacts.map((item) => item.fileName).sort(), [...new Set(all)].sort())
  assert.equal(new Set(all).size, all.length - 1)
})
