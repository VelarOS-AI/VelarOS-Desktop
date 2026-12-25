#!/usr/bin/env node
// 用途：在本机原生构建并幂等上传 macOS 软件 staged 资产，交给远端 Windows/Linux 工作流补齐最终候选。
import { readFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { coreArtifactName } from '../build/desktopProfile.mjs'
import { resolveGeneratedPath } from '../generatedPaths.mjs'
import { canonicalJson } from './canonicalJson.mjs'
import {
  desktopEditions,
  desktopPlatformFiles,
  softwareArtifactRule,
  macReleaseStatus,
} from './desktopReleaseLayout.mjs'
import { createBuildPlan, GitHubReleaseProbe } from './planReleaseBuilds.mjs'
import { withPreviousMacRuntimePackages } from './previousMacRuntimePackages.mjs'
import {
  applyAttestations,
  buildSoftwarePlan,
  buildStagedOnlyPlan,
  buildStagedReleaseManifest,
  GitHubReleaseClient,
  loadDesktopReleaseNote,
  loadStagedArtifacts,
  stagedManifestFileName,
  stagePlan,
} from './publishReleaseCandidates.mjs'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const platformKey = 'darwin-arm64'
const localManifestRoot = resolveGeneratedPath(
  repoRoot,
  'releaseMetadata',
  'local-mac-staged-manifests'
)
async function applyMacReleaseAttestations(plan, { read = readFile } = {}) {
  for (const { profile, softwareProduct } of desktopEditions) {
    const artifacts = plan.artifacts.filter((artifact) =>
      artifact.softwareProducts.includes(softwareProduct)
    )
    const path = resolveGeneratedPath(
      repoRoot,
      'releaseMetadata',
      `mac-${profile}-release-attestations-core.json`
    )
    const report = JSON.parse(await read(path, 'utf8'))
    applyAttestations([{ artifacts }], report)
    for (const artifact of artifacts) {
      const expected = macReleaseStatus(artifact.format)
      if (report.artifacts[artifact.fileName]?.signatureStatus !== expected) {
        throw new Error(
          `macOS ${profile} 缺少真实校验 attestation：${artifact.fileName} (${expected})`
        )
      }
    }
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

async function attachSoftwareReleaseNote(plan, loadReleaseNote = loadDesktopReleaseNote) {
  plan.releaseNote = await loadReleaseNote(plan.version)
  return plan
}

function preflightMacCandidateLayout({ version, channel }) {
  const plan = buildStagedOnlyPlan({ desktopVersion: version, channel, paired: true })
  const files = desktopPlatformFiles('darwin', 'arm64', version)
  const core = coreArtifactName('darwin', 'arm64', version)
  const shared = [...files].filter(([, products]) => products.length > 1)
  if (shared.length !== 1 || shared[0][0] !== core)
    throw new Error('macOS 两个规格必须共用唯一核心包')
  plan.artifacts = [...files].map(([fileName, softwareProducts]) => ({
    fileName,
    softwareProducts,
    ...softwareArtifactRule(fileName),
  }))
  return plan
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

async function stageMacReleaseCandidates(
  {
    channel,
    dryRun,
    sourceRepository,
    sourceCommit,
    targetRepository = '',
    releaseToken = '',
    replaceExisting = false,
    catalogVerification,
    runCommand,
  },
  {
    host,
    probe,
    client,
    installersDirectory = resolveGeneratedPath(repoRoot, 'desktopRelease'),
    manifestDirectory = localManifestRoot,
    readAttestations = readFile,
    usePreviousRuntime = withPreviousMacRuntimePackages,
  } = {}
) {
  assertMacPackagingHost(host)
  if (typeof runCommand !== 'function') throw new Error('缺少本机发布命令执行器')

  // 没有显式校验配置时不传这个键，交给 GitHubReleaseProbe 的默认值解析。
  const probeOptions = { repository: targetRepository, token: releaseToken }
  if (catalogVerification) probeOptions.catalogVerification = catalogVerification
  if (!dryRun) probe ??= new GitHubReleaseProbe(probeOptions)
  const buildPlan = await createBuildPlan({ channel, dryRun, probe, replaceExisting, sourceCommit })
  if (!dryRun)
    client ??= new GitHubReleaseClient({
      repository: targetRepository,
      token: releaseToken,
      channel,
    })
  if (client) await client.assertPublicRepository()

  const softwareDescriptor = buildStagedOnlyPlan({
    desktopVersion: buildPlan.software.version,
    channel,
    paired: true,
  })
  if (buildPlan.software.needed) await attachSoftwareReleaseNote(softwareDescriptor)
  const softwareAlreadyStaged =
    !dryRun &&
    buildPlan.software.needed &&
    (await hasCurrentStage({
      client,
      plan: softwareDescriptor,
      sourceCommit,
      allowSourceReplacement: replaceExisting,
    }))
  if (softwareAlreadyStaged) console.log(`reuse staged ${softwareDescriptor.tag}/${platformKey}`)
  if (!buildPlan.software.needed || softwareAlreadyStaged)
    return { buildPlan, softwareBuilt: false }

  // stagePlan 在首次上传前就保存该回执，同一次构建在网络中断后仍可恢复。
  const localManifest = join(
    manifestDirectory,
    stagedManifestFileName(softwareDescriptor, platformKey)
  )
  const retained =
    dryRun || replaceExisting
      ? null
      : await readFile(localManifest, 'utf8').then(JSON.parse, (error) => {
          if (error.code === 'ENOENT') return null
          throw error
        })
  const reuseLocal = retained?.sourceCommit === sourceCommit
  if (!reuseLocal) {
    const version = buildPlan.software.version
    preflightMacCandidateLayout({ version, channel })
    const build = (previousPackages) =>
      runCommand('bun', ['run', 'scripts:run', 'package:mac:both'], {
        env: {
          VELAROS_DESKTOP_UPDATE_CHANNEL: channel,
          VELAROS_DESKTOP_UPDATES: 'core',
          VELAROS_DESKTOP_PREVIOUS_MAC_PACKAGES: previousPackages ?? '',
        },
      })
    if (dryRun) await build()
    else await usePreviousRuntime({ version, channel, client, probe }, build)
    await runCommand('bun', ['test', './tests/scripts/publishing/nativeDesktopMedia.test.ts'], {
      env: { VELAROS_TEST_DESKTOP_MEDIA: installersDirectory },
    })
  }
  const plan = await buildSoftwarePlan({
    installersDirectory,
    version: softwareDescriptor.version,
    channel,
    paired: true,
    platformKey,
  })
  plan.releaseNote = softwareDescriptor.releaseNote
  await applyMacReleaseAttestations(plan, { read: readAttestations })
  if (
    reuseLocal &&
    canonicalJson(retained) !==
      canonicalJson(buildStagedReleaseManifest(plan, platformKey, sourceCommit))
  ) {
    throw new Error(`${localManifest} 与保留的安装介质不一致，无法续传`)
  }
  if (dryRun) {
    console.log(`dry-run: local ${platformKey} software candidate validated; no upload`)
  } else {
    await stagePlan({
      plan,
      platformKey,
      client,
      manifestDirectory,
      sourceRepository,
      sourceCommit,
      replaceExisting,
    })
  }
  return { buildPlan, softwareBuilt: !reuseLocal }
}

export {
  applyMacReleaseAttestations,
  attachSoftwareReleaseNote,
  assertMacPackagingHost,
  preflightMacCandidateLayout,
  stageMacReleaseCandidates,
}
