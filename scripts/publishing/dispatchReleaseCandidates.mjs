#!/usr/bin/env node
// 用途：在本地完成版本、Git、GitHub 权限和私有仓库预检后，一键触发三平台 Release 候选工作流。
import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const ALLOWED_CHANNELS = new Set(['stable', 'beta', 'canary'])
const REPOSITORY_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/u
const RELEASE_ENVIRONMENT = 'release-candidates'
const REQUIRED_PUBLISH_SECRETS = [
  'VELAROS_RELEASE_REPO_TOKEN',
  'CSC_LINK',
  'CSC_KEY_PASSWORD',
  'APPLE_ID',
  'APPLE_APP_SPECIFIC_PASSWORD',
  'APPLE_TEAM_ID',
]

function parseArguments(argv) {
  const options = { channel: 'stable', dryRun: false, checkOnly: false }
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]
    if (argument === '--dry-run') {
      options.dryRun = true
      continue
    }
    if (argument === '--check-only') {
      options.checkOnly = true
      continue
    }
    if (argument === '--help' || argument === '-h') {
      options.help = true
      continue
    }
    if (argument !== '--channel') throw new Error(`未知参数：${argument}`)
    const value = argv[index + 1]
    if (!value) throw new Error('--channel 缺少参数值')
    options.channel = value
    index += 1
  }
  if (!ALLOWED_CHANNELS.has(options.channel)) {
    throw new Error(`--channel 只支持 ${[...ALLOWED_CHANNELS].join(' / ')}`)
  }
  return options
}

function printHelp() {
  console.log(`
用法：
  bun run release:one-click --channel stable
  bun run release:one-click --channel canary --dry-run
  bun run release:one-click --check-only

说明：
  --dry-run     强制触发三平台构建验证，但不访问或修改目标 Release 仓库
  --check-only  只做本地和 GitHub 配置预检，不触发 Actions

真实发布会先检查目标 GitHub Release；已有完整同版本候选时不重复构建或上传。
`)
}

function buildDispatchInputs(options) {
  return {
    channel: options.channel,
    dry_run: options.dryRun ? 'true' : 'false',
    confirm_upload: options.dryRun ? 'false' : 'true',
  }
}

async function command(executable, args) {
  try {
    const result = await execFileAsync(executable, args, {
      cwd: repoRoot,
      env: process.env,
      maxBuffer: 10 * 1024 * 1024,
    })
    return result.stdout.trim()
  } catch (error) {
    const detail = String(error?.stderr ?? error?.message ?? error).trim()
    throw new Error(`${executable} ${args.join(' ')} 失败${detail ? `：${detail}` : ''}`)
  }
}

async function preflight({ requirePublishConfig = true, execute = command } = {}) {
  const packageJson = JSON.parse(await readFile(resolve(repoRoot, 'package.json'), 'utf8'))
  if (
    typeof packageJson.version !== 'string' ||
    !/^[0-9][0-9A-Za-z.+_-]*$/u.test(packageJson.version)
  ) {
    throw new Error('package.json version 无效；脚本不会自动提升版本')
  }

  const status = await execute('git', ['status', '--porcelain=v1', '--untracked-files=all'])
  if (status) throw new Error('工作区不干净；请先明确提交当前版本，脚本不会自动提交或 bump')

  const branch = await execute('git', ['symbolic-ref', '--quiet', '--short', 'HEAD'])
  await execute('git', ['fetch', '--quiet'])
  const [localHead, upstreamHead] = await Promise.all([
    execute('git', ['rev-parse', 'HEAD']),
    execute('git', ['rev-parse', '@{upstream}']),
  ])
  if (localHead !== upstreamHead) {
    throw new Error('当前提交与 upstream 不一致；请先 push，再触发远端构建')
  }

  await execute('gh', ['auth', 'status'])
  const sourceRepository = await execute('gh', [
    'repo',
    'view',
    '--json',
    'nameWithOwner',
    '--jq',
    '.nameWithOwner',
  ])
  if (!REPOSITORY_PATTERN.test(sourceRepository)) throw new Error('无法确定 GitHub 源仓库')

  let targetRepository = null
  if (requirePublishConfig) {
    targetRepository = await execute('gh', [
      'variable',
      'get',
      'VELAROS_RELEASE_REPOSITORY',
      '--repo',
      sourceRepository,
    ])
    if (!REPOSITORY_PATTERN.test(targetRepository)) {
      throw new Error('Actions variable VELAROS_RELEASE_REPOSITORY 未配置为 owner/repository')
    }
    const visibility = await execute('gh', [
      'repo',
      'view',
      targetRepository,
      '--json',
      'visibility',
      '--jq',
      '.visibility',
    ])
    if (visibility !== 'PRIVATE') throw new Error(`目标仓库 ${targetRepository} 不是 PRIVATE`)

    const secretNames = JSON.parse(
      await execute('gh', [
        'secret',
        'list',
        '--env',
        RELEASE_ENVIRONMENT,
        '--repo',
        sourceRepository,
        '--json',
        'name',
      ])
    ).map((entry) => entry.name)
    const missingSecrets = REQUIRED_PUBLISH_SECRETS.filter(
      (secretName) => !secretNames.includes(secretName)
    )
    if (missingSecrets.length > 0)
      throw new Error(
        `Environment ${RELEASE_ENVIRONMENT} 缺少真实签名发布所需 secret：${missingSecrets.join(', ')}`
      )
  }

  return {
    branch,
    localHead,
    sourceRepository,
    targetRepository,
    version: packageJson.version,
  }
}

async function run(options) {
  const context = await preflight({ requirePublishConfig: !options.dryRun })
  console.log(
    `preflight ok: ${context.sourceRepository}@${context.localHead.slice(0, 12)}${context.targetRepository ? ` -> ${context.targetRepository}` : ' (build-only dry-run)'}`
  )
  console.log(`Desktop version: ${context.version}; no version bump was performed.`)
  if (options.checkOnly) return context

  const dispatchInputs = buildDispatchInputs(options)
  await command('gh', [
    'workflow',
    'run',
    'release.yml',
    '--repo',
    context.sourceRepository,
    '--ref',
    context.branch,
    '-f',
    `channel=${dispatchInputs.channel}`,
    '-f',
    `dry_run=${dispatchInputs.dry_run}`,
    '-f',
    `confirm_upload=${dispatchInputs.confirm_upload}`,
  ])
  console.log(
    `dispatched Build Release Candidates (${options.channel}${options.dryRun ? ', dry-run' : ''})`
  )
  console.log(
    `Track it with: gh run list --repo ${context.sourceRepository} --workflow release.yml`
  )
  return context
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try {
    const options = parseArguments(process.argv.slice(2))
    if (options.help) printHelp()
    else await run(options)
  } catch (error) {
    console.error(`✗ ${error instanceof Error ? error.message : String(error)}`)
    process.exitCode = 1
  }
}

export { buildDispatchInputs, parseArguments, preflight, run }
