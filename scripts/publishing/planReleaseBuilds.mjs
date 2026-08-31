#!/usr/bin/env node
// 用途：在原生构建前检查公开 GitHub Release；完整同版本直接复用，避免重复构建/上传。
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { getResourcePluginCatalog } from '../build/resourcePluginCatalog.mjs'
import { resolveGeneratedPath } from '../generatedPaths.mjs'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const API_VERSION = '2022-11-28'
const repositoryPattern = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/u

function parseArguments(argv) {
  const options = {
    channel: 'stable',
    repository: process.env.VELAROS_RELEASE_REPOSITORY ?? '',
    token: process.env.VELAROS_RELEASE_REPO_TOKEN ?? '',
    dryRun: false,
    replaceExisting: false,
    githubOutput: process.env.GITHUB_OUTPUT ?? '',
    planPath: resolveGeneratedPath(repoRoot, 'releaseMetadata', 'release-build-plan.json'),
  }
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]
    if (argument === '--dry-run') {
      options.dryRun = true
      continue
    }
    if (argument === '--replace-existing') {
      options.replaceExisting = true
      continue
    }
    const value = argv[index + 1]
    if (!value || value.startsWith('--')) throw new Error(`${argument} 缺少参数值`)
    index += 1
    if (argument === '--channel') options.channel = value
    else if (argument === '--repository') options.repository = value
    else if (argument === '--github-output') options.githubOutput = resolve(value)
    else if (argument === '--plan') options.planPath = resolve(value)
    else throw new Error(`未知参数：${argument}`)
  }
  if (!options.dryRun && !repositoryPattern.test(options.repository)) {
    throw new Error('目标仓库必须使用 owner/repository 格式')
  }
  if (!new Set(['stable', 'canary']).has(options.channel)) {
    throw new Error('--channel 只支持 stable / canary')
  }
  if (!options.dryRun && !options.token) throw new Error('缺少 VELAROS_RELEASE_REPO_TOKEN')
  return options
}

class GitHubReleaseProbe {
  constructor({ repository, token, request = fetch }) {
    this.repository = repository
    this.token = token
    this.request = request
  }

  async api(path, acceptedStatuses = [200]) {
    const response = await this.request(`https://api.github.com${path}`, {
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${this.token}`,
        'X-GitHub-Api-Version': API_VERSION,
        'User-Agent': 'velaros-release-build-planner',
      },
    })
    if (!acceptedStatuses.includes(response.status)) {
      throw new Error(
        `GitHub API ${path} 返回 ${response.status}: ${(await response.text()).slice(0, 300)}`
      )
    }
    return response.status === 404 ? null : response.json()
  }

  async assertPublicRepository() {
    const repository = await this.api(`/repos/${this.repository}`)
    if (repository.private !== false || repository.visibility !== 'public') {
      throw new Error(`拒绝发布：目标仓库 ${this.repository} 不是 public`)
    }
  }

  async releaseByTag(tag) {
    return this.api(
      `/repos/${this.repository}/releases/tags/${encodeURIComponent(tag)}`,
      [200, 404]
    )
  }

  async releaseAssets(releaseId) {
    const assets = []
    for (let page = 1; ; page += 1) {
      const batch = await this.api(
        `/repos/${this.repository}/releases/${releaseId}/assets?per_page=100&page=${page}`
      )
      assets.push(...batch)
      if (batch.length < 100) return assets
    }
  }

  async hasCompleteCandidate(tag, manifestPattern) {
    const release = await this.releaseByTag(tag)
    if (!release) return false
    if (release.draft || !release.prerelease) {
      throw new Error(`${tag} 已存在但不是 published prerelease candidate`)
    }
    const assets = await this.releaseAssets(release.id)
    return assets.some((asset) => manifestPattern.test(asset.name))
  }
}

async function createBuildPlan({ channel = 'stable', dryRun, probe, replaceExisting = false }) {
  const packageJson = JSON.parse(await readFile(join(repoRoot, 'package.json'), 'utf8'))
  const desktopVersion = packageJson.version
  if (typeof desktopVersion !== 'string' || !/^[0-9][0-9A-Za-z.+_-]*$/u.test(desktopVersion)) {
    throw new Error('package.json version 无效')
  }
  const plugins = await getResourcePluginCatalog()
  if (!dryRun) await probe.assertPublicRepository()

  const softwareTag = `desktop-v${desktopVersion}`
  const softwareCompleteForChannel = dryRun
    ? false
    : await probe.hasCompleteCandidate(
        softwareTag,
        new RegExp(`^candidate-desktop-v${escapeRegExp(desktopVersion)}-${channel}\\.json$`, 'u')
      )
  if (
    !dryRun &&
    !softwareCompleteForChannel &&
    (await probe.hasCompleteCandidate(
      softwareTag,
      new RegExp(
        `^candidate-desktop-v${escapeRegExp(desktopVersion)}-(?:stable|beta|canary)\\.json$`,
        'u'
      )
    ))
  ) {
    throw new Error(
      `${softwareTag} 已固定为其他 Desktop 更新通道；请提升版本后按 ${channel} 重新构建`
    )
  }
  const softwareComplete = !replaceExisting && softwareCompleteForChannel

  const pluginPlans = []
  for (const plugin of plugins) {
    const tag = `plugin-${plugin.id}-v${plugin.version}`
    const complete = dryRun
      ? false
      : await probe.hasCompleteCandidate(
          tag,
          new RegExp(
            `^candidate-plugin-${escapeRegExp(plugin.id)}-v${escapeRegExp(plugin.version)}-(?:stable|beta|canary)\\.json$`,
            'u'
          )
        )
    pluginPlans.push({ id: plugin.id, version: plugin.version, tag, needed: !complete })
  }

  return {
    schemaVersion: 1,
    mode: replaceExisting
      ? 'forced-software-replacement'
      : dryRun
        ? 'build-validation'
        : 'remote-version-check',
    software: {
      version: desktopVersion,
      channel,
      tag: softwareTag,
      needed: !softwareComplete,
      replaceExisting,
    },
    plugins: pluginPlans,
  }
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
}

function githubOutputs(plan) {
  const pluginIds = plan.plugins.filter(({ needed }) => needed).map(({ id }) => id)
  return {
    software_needed: String(plan.software.needed),
    plugins_needed: String(pluginIds.length > 0),
    plugin_ids: pluginIds.join(' '),
    all_existing: String(!plan.software.needed && pluginIds.length === 0),
  }
}

async function run(options) {
  const probe = options.dryRun
    ? null
    : new GitHubReleaseProbe({ repository: options.repository, token: options.token })
  const plan = await createBuildPlan({
    channel: options.channel,
    dryRun: options.dryRun,
    probe,
    replaceExisting: options.replaceExisting,
  })
  await mkdir(dirname(options.planPath), { recursive: true })
  await writeFile(options.planPath, `${JSON.stringify(plan, null, 2)}\n`)

  const outputs = githubOutputs(plan)
  if (options.githubOutput) {
    await appendFile(
      options.githubOutput,
      `${Object.entries(outputs)
        .map(([key, value]) => `${key}=${value}`)
        .join('\n')}\n`
    )
  }
  console.log(
    `release build plan: software=${outputs.software_needed}, plugins=${outputs.plugin_ids || 'none'}`
  )
  if (outputs.all_existing === 'true') {
    console.log(
      'all versions already have complete GitHub candidates; no native build or upload needed'
    )
  }
  return plan
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  run(parseArguments(process.argv.slice(2))).catch((error) => {
    console.error(`✗ ${error instanceof Error ? error.message : String(error)}`)
    process.exitCode = 1
  })
}

export { GitHubReleaseProbe, createBuildPlan, githubOutputs, parseArguments, run }
