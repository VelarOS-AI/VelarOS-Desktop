#!/usr/bin/env node
// 用途：在本机原生构建并幂等上传 macOS 软件与资源插件 staged 资产，交给远端 Windows/Linux 工作流补齐最终候选。
import { cp, mkdir, readdir, rm } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { createBuildPlan, GitHubReleaseProbe } from './planReleaseBuilds.mjs'
import {
  buildPluginPlans,
  buildSoftwarePlan,
  GitHubReleaseClient,
  loadStagedArtifacts,
  stagePlan,
} from './publishReleaseCandidates.mjs'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const platformKey = 'darwin-arm64'
const localCandidateRoot = join(repoRoot, 'release-candidates', 'local-mac')
const localInstallersRoot = join(
  localCandidateRoot,
  'installers',
  `velaros-installer-${platformKey}`
)
const localManifestRoot = join(repoRoot, 'dist-release', 'local-mac-staged-manifests')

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

function isMacInstallerAsset(fileName) {
  return (
    fileName.endsWith('.dmg') ||
    fileName.endsWith('-mac.zip') ||
    fileName === 'latest-mac.yml' ||
    fileName.endsWith('.dmg.blockmap') ||
    fileName.endsWith('-mac.zip.blockmap')
  )
}

async function collectMacInstallers() {
  const releaseRoot = join(repoRoot, 'release')
  const entries = await readdir(releaseRoot, { withFileTypes: true })
  const files = entries.filter((entry) => entry.isFile() && isMacInstallerAsset(entry.name))
  if (!files.some((entry) => entry.name.endsWith('.dmg'))) {
    throw new Error('本机 macOS 打包完成后没有找到 release/*.dmg')
  }
  if (!files.some((entry) => entry.name.endsWith('-mac.zip'))) {
    throw new Error('本机 macOS 打包完成后没有找到 release/*-mac.zip')
  }
  await rm(join(localCandidateRoot, 'installers'), { recursive: true, force: true })
  await mkdir(localInstallersRoot, { recursive: true })
  for (const entry of files) {
    await cp(join(releaseRoot, entry.name), join(localInstallersRoot, entry.name))
  }
  return join(localCandidateRoot, 'installers')
}

async function hasCurrentStage({ client, plan, sourceCommit }) {
  return Boolean(
    await loadStagedArtifacts({
      plan,
      platformKey,
      client,
      sourceCommit,
      required: false,
    })
  )
}

async function stageMacReleaseCandidates({
  channel,
  dryRun,
  sourceRepository,
  sourceCommit,
  targetRepository = '',
  releaseToken = '',
  replaceExisting = false,
  runCommand,
}) {
  assertMacPackagingHost()
  if (typeof runCommand !== 'function') throw new Error('缺少本机发布命令执行器')

  const probe = dryRun
    ? null
    : new GitHubReleaseProbe({ repository: targetRepository, token: releaseToken })
  const buildPlan = await createBuildPlan({ dryRun, probe, replaceExisting })
  const client = dryRun
    ? null
    : new GitHubReleaseClient({ repository: targetRepository, token: releaseToken })
  if (client) await client.assertPrivateRepository()

  const softwareDescriptor = softwarePlanDescriptor(buildPlan.software.version, channel)
  const softwareAlreadyStaged =
    !dryRun &&
    !replaceExisting &&
    buildPlan.software.needed &&
    (await hasCurrentStage({ client, plan: softwareDescriptor, sourceCommit }))
  const softwareNeedsLocalBuild = buildPlan.software.needed && !softwareAlreadyStaged

  const pluginsNeedingLocalBuild = []
  for (const plugin of buildPlan.plugins.filter(({ needed }) => needed)) {
    const descriptor = pluginPlanDescriptor(plugin, channel)
    const alreadyStaged =
      !dryRun && (await hasCurrentStage({ client, plan: descriptor, sourceCommit }))
    if (!alreadyStaged) pluginsNeedingLocalBuild.push(plugin)
    else console.log(`reuse staged ${descriptor.tag}/${platformKey}`)
  }

  if (softwareAlreadyStaged) console.log(`reuse staged ${softwareDescriptor.tag}/${platformKey}`)
  if (softwareNeedsLocalBuild) {
    await runCommand('node', ['scripts/package-scripts/run.mjs', 'package:mac'])
    const installersDirectory = await collectMacInstallers()
    const softwarePlan = await buildSoftwarePlan({
      installersDirectory,
      version: buildPlan.software.version,
      channel,
    })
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
    await rm(join(repoRoot, 'dist-plugins'), { recursive: true, force: true })
    await runCommand('node', ['scripts/build/buildResourcePlugins.mjs', ...pluginIds])
    await runCommand('node', ['scripts/build/packagePluginArtifacts.mjs', ...pluginIds])
    const pluginPlans = await buildPluginPlans({
      pluginsDirectory: join(repoRoot, 'dist-plugins'),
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
  assertMacPackagingHost,
  collectMacInstallers,
  isMacInstallerAsset,
  stageMacReleaseCandidates,
}
