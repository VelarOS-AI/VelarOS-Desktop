#!/usr/bin/env node
// 用途：在本机原生构建并幂等上传 macOS 软件与资源插件 staged 资产，交给远端 Windows/Linux 工作流补齐最终候选。
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { resolveGeneratedPath } from '../generatedPaths.mjs'
import { createBuildPlan, GitHubReleaseProbe } from './planReleaseBuilds.mjs'
import {
  applyAttestations,
  buildPluginPlans,
  buildSoftwarePlan,
  GitHubReleaseClient,
  loadDesktopReleaseNote,
  loadStagedArtifacts,
  stagePlan,
} from './publishReleaseCandidates.mjs'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const platformKey = 'darwin-arm64'
const localCandidateRoot = resolveGeneratedPath(repoRoot, 'releaseCandidates', 'local-mac')
const localInstallersRoot = join(
  localCandidateRoot,
  'installers',
  `velaros-installer-${platformKey}`
)
const localManifestRoot = resolveGeneratedPath(
  repoRoot,
  'releaseMetadata',
  'local-mac-staged-manifests'
)
const macReleaseAttestationsPath = resolveGeneratedPath(
  repoRoot,
  'releaseMetadata',
  'mac-release-attestations.json'
)

async function applyMacReleaseAttestations(
  plan,
  { attestationsPath = macReleaseAttestationsPath, read = readFile } = {}
) {
  const attestations = JSON.parse(await read(attestationsPath, 'utf8'))
  applyAttestations([plan], attestations)
  const unattested = plan.artifacts.filter(({ signatureStatus }) => signatureStatus === 'unsigned')
  if (unattested.length > 0) {
    throw new Error(
      `macOS 候选缺少真实校验 attestation：${unattested.map(({ fileName }) => fileName).join(', ')}`
    )
  }
  return plan
}

function assertMacPackagingHost(host = { platform: process.platform, arch: process.arch }) {
  if (host.platform !== 'darwin' || host.arch !== 'arm64') {
    throw new Error(
      `本机 macOS 发布要求 darwin-arm64，当前是 ${host.platform}-${host.arch}；请在 Apple 芯片 Mac 上运行`
    )
  }
}

function softwarePlanDescriptor(version, channel) {
  return {
    kind: 'software',
    version,
    channel,
    tag: `desktop-v${version}`,
    title: `VelarOS Desktop v${version} candidate`,
    artifacts: [],
  }
}

function pluginPlanDescriptor(plugin, channel) {
  return {
    kind: 'plugin',
    pluginId: plugin.id,
    version: plugin.version,
    channel,
    tag: plugin.tag,
    title: `VelarOS ${plugin.id} plugin v${plugin.version} candidate`,
    artifacts: [],
  }
}

async function attachSoftwareReleaseNote(plan, loadReleaseNote = loadDesktopReleaseNote) {
  plan.releaseNote = await loadReleaseNote(plan.version)
  return plan
}

function isMacInstallerAsset(fileName) {
  return (
    fileName.endsWith('.dmg') ||
    fileName.endsWith('-mac.zip') ||
    fileName === 'latest-mac.yml' ||
    fileName.endsWith('.dmg.blockmap') ||
    fileName.endsWith('-mac.zip.blockmap')
  )
}

function isMacInstallerAssetForVersion(fileName, version) {
  return new Set([
    `VelarOS-Desktop-${version}-arm64.dmg`,
    `VelarOS-Desktop-${version}-arm64.dmg.blockmap`,
    `VelarOS-Desktop-${version}-arm64-mac.zip`,
    `VelarOS-Desktop-${version}-arm64-mac.zip.blockmap`,
    'latest-mac.yml',
  ]).has(fileName)
}

async function collectMacInstallers(version) {
  const releaseRoot = resolveGeneratedPath(repoRoot, 'desktopRelease')
  const entries = await readdir(releaseRoot, { withFileTypes: true })
  const files = entries.filter(
    (entry) => entry.isFile() && isMacInstallerAssetForVersion(entry.name, version)
  )
  if (!files.some((entry) => entry.name.endsWith('.dmg'))) {
    throw new Error('本机 macOS 打包完成后没有找到 artifacts/desktop/*.dmg')
  }
  if (!files.some((entry) => entry.name.endsWith('-mac.zip'))) {
    throw new Error('本机 macOS 打包完成后没有找到 artifacts/desktop/*-mac.zip')
  }
  await rm(join(localCandidateRoot, 'installers'), { recursive: true, force: true })
  await mkdir(localInstallersRoot, { recursive: true })
  for (const entry of files) {
    await cp(join(releaseRoot, entry.name), join(localInstallersRoot, entry.name))
  }
  return join(localCandidateRoot, 'installers')
}

async function preflightMacCandidateLayout({ version, channel }) {
  const root = await mkdtemp(join(tmpdir(), 'velaros-mac-candidate-preflight-'))
  const installersDirectory = join(root, 'velaros-installer-darwin-arm64')
  const expectedFiles = [
    `VelarOS-Desktop-${version}-arm64.dmg`,
    `VelarOS-Desktop-${version}-arm64.dmg.blockmap`,
    `VelarOS-Desktop-${version}-arm64-mac.zip`,
    `VelarOS-Desktop-${version}-arm64-mac.zip.blockmap`,
    'latest-mac.yml',
  ]
  try {
    await mkdir(installersDirectory, { recursive: true })
    await Promise.all(
      expectedFiles.map((fileName) => writeFile(join(installersDirectory, fileName), fileName))
    )
    return await buildSoftwarePlan({ installersDirectory: root, version, channel })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

async function hasCurrentStage({ client, plan, sourceCommit, allowSourceReplacement = false }) {
  try {
    return Boolean(
      await loadStagedArtifacts({
        plan,
        platformKey,
        client,
        sourceCommit,
        required: false,
      })
    )
  } catch (error) {
    if (allowSourceReplacement && /staged source commit/u.test(String(error?.message ?? error))) {
      return false
    }
    throw error
  }
}

async function stageMacReleaseCandidates({
  kind = 'all',
  channel,
  dryRun,
  sourceRepository,
  sourceCommit,
  targetRepository = '',
  releaseToken = '',
  replaceExisting = false,
  catalogVerification,
  runCommand,
}) {
  assertMacPackagingHost()
  if (typeof runCommand !== 'function') throw new Error('缺少本机发布命令执行器')
  if (!new Set(['all', 'software', 'plugins']).has(kind)) {
    throw new Error(`macOS staged kind 无效：${kind}`)
  }

  // 没有显式校验配置时不传这个键，交给 GitHubReleaseProbe 的默认值解析。
  const probeOptions = { repository: targetRepository, token: releaseToken }
  if (catalogVerification) probeOptions.catalogVerification = catalogVerification
  const probe = dryRun ? null : new GitHubReleaseProbe(probeOptions)
  const buildPlan = await createBuildPlan({ channel, dryRun, probe, replaceExisting })
  const client = dryRun
    ? null
    : new GitHubReleaseClient({ repository: targetRepository, token: releaseToken })
  if (client) await client.assertPublicRepository()

  const softwareDescriptor = softwarePlanDescriptor(buildPlan.software.version, channel)
  if (kind !== 'plugins' && buildPlan.software.needed) {
    await attachSoftwareReleaseNote(softwareDescriptor)
  }
  const softwareAlreadyStaged =
    kind !== 'plugins' &&
    !dryRun &&
    buildPlan.software.needed &&
    (await hasCurrentStage({
      client,
      plan: softwareDescriptor,
      sourceCommit,
      allowSourceReplacement: replaceExisting,
    }))
  const softwareNeedsLocalBuild =
    kind !== 'plugins' && buildPlan.software.needed && !softwareAlreadyStaged

  const pluginsNeedingLocalBuild = []
  for (const plugin of buildPlan.plugins.filter(({ needed }) => kind !== 'software' && needed)) {
    const descriptor = pluginPlanDescriptor(plugin, channel)
    const alreadyStaged =
      !dryRun && (await hasCurrentStage({ client, plan: descriptor, sourceCommit }))
    if (!alreadyStaged) pluginsNeedingLocalBuild.push(plugin)
    else console.log(`reuse staged ${descriptor.tag}/${platformKey}`)
  }

  if (softwareAlreadyStaged) console.log(`reuse staged ${softwareDescriptor.tag}/${platformKey}`)
  if (softwareNeedsLocalBuild) {
    await preflightMacCandidateLayout({
      version: buildPlan.software.version,
      channel,
    })
    console.log('macOS candidate layout preflight ok; starting signed/notarized package build')
    await runCommand('bun', ['run', 'scripts:run', 'package:mac'], {
      env: { VELAROS_DESKTOP_UPDATE_CHANNEL: channel },
    })
    const installersDirectory = await collectMacInstallers(buildPlan.software.version)
    const softwarePlan = await buildSoftwarePlan({
      installersDirectory,
      version: buildPlan.software.version,
      channel,
    })
    softwarePlan.releaseNote = softwareDescriptor.releaseNote
    await applyMacReleaseAttestations(softwarePlan)
    if (dryRun) {
      console.log(`dry-run: local ${platformKey} software candidate validated; no upload`)
    } else {
      await stagePlan({
        plan: softwarePlan,
        platformKey,
        client,
        manifestDirectory: localManifestRoot,
        sourceRepository,
        sourceCommit,
        replaceExisting,
      })
    }
  }

  if (pluginsNeedingLocalBuild.length > 0) {
    const pluginIds = pluginsNeedingLocalBuild.map(({ id }) => id)
    await rm(resolveGeneratedPath(repoRoot, 'plugins'), { recursive: true, force: true })
    await runCommand('node', ['scripts/build/buildResourcePlugins.mjs', ...pluginIds])
    await runCommand('node', ['scripts/build/packagePluginArtifacts.mjs', ...pluginIds])
    const pluginPlans = await buildPluginPlans({
      pluginsDirectory: resolveGeneratedPath(repoRoot, 'plugins'),
      channel,
    })
    if (dryRun) {
      console.log(`dry-run: local ${platformKey} plugin candidates validated; no upload`)
    } else {
      for (const plan of pluginPlans) {
        await stagePlan({
          plan,
          platformKey,
          client,
          manifestDirectory: localManifestRoot,
          sourceRepository,
          sourceCommit,
        })
      }
    }
  }

  return {
    buildPlan,
    softwareBuilt: softwareNeedsLocalBuild,
    pluginIdsBuilt: pluginsNeedingLocalBuild.map(({ id }) => id),
  }
}

export {
  applyMacReleaseAttestations,
  attachSoftwareReleaseNote,
  assertMacPackagingHost,
  collectMacInstallers,
  isMacInstallerAsset,
  isMacInstallerAssetForVersion,
  preflightMacCandidateLayout,
  stageMacReleaseCandidates,
}
