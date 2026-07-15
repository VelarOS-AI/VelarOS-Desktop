#!/usr/bin/env node
// 用途：本机构建并 staged 上传 macOS 候选后，一键触发 GitHub 补齐 Windows/Linux 候选。
import { execFile, spawn } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

import { assertMacPackagingHost, stageMacReleaseCandidates } from './stageMacReleaseCandidates.mjs'

const execFileAsync = promisify(execFile)
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const ALLOWED_CHANNELS = new Set(['stable', 'beta', 'canary'])
const REPOSITORY_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/u
const RELEASE_ENVIRONMENT = 'release-candidates'
const REQUIRED_PUBLISH_SECRETS = ['VELAROS_RELEASE_REPO_TOKEN']

function parseArguments(argv) {
  const options = {
    channel: 'stable',
    dryRun: false,
    checkOnly: false,
    replaceExisting: false,
  }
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
    if (argument === '--replace-existing') {
      options.replaceExisting = true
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
  bun run release:one-click --channel canary --replace-existing
  bun run release:one-click --channel canary --dry-run
  bun run release:one-click --check-only

说明：
  --dry-run     本机验证 macOS，远端验证 Windows/Linux；不修改目标 Release 仓库
  --check-only  只做本机和 GitHub 配置预检，不构建、不上传、不触发 Actions
  --replace-existing
                显式替换当前 Desktop 同版本资产并让 Cloud 原位重绑定；插件仍保持不可变

真实发布先在本机构建并上传 macOS staged 资产，再让 GitHub 只构建 Windows/Linux 并补齐完整候选。
`)
}

function buildDispatchInputs(options) {
  return {
    channel: options.channel,
    dry_run: options.dryRun ? 'true' : 'false',
    confirm_upload: options.dryRun ? 'false' : 'true',
    replace_existing: options.replaceExisting ? 'true' : 'false',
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

async function inheritedCommand(executable, args) {
  await new Promise((resolveCommand, rejectCommand) => {
    const child = spawn(executable, args, { cwd: repoRoot, env: process.env, stdio: 'inherit' })
    child.on('error', rejectCommand)
    child.on('exit', (code, signal) => {
      if (code === 0) resolveCommand()
      else {
        rejectCommand(
          new Error(
            `${executable} ${args.join(' ')} ${signal ? `收到 ${signal}` : `退出码 ${String(code)}`}`
          )
        )
      }
    })
  })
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
  let releaseToken = ''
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
        `Environment ${RELEASE_ENVIRONMENT} 缺少远端发布所需 secret：${missingSecrets.join(', ')}`
      )
    releaseToken =
      process.env.VELAROS_RELEASE_REPO_TOKEN?.trim() ||
      (await execute('gh', ['auth', 'token'])).trim()
    if (!releaseToken) {
      throw new Error(
        '本机缺少可写 Release 仓库的凭据；请登录 gh 或设置 VELAROS_RELEASE_REPO_TOKEN'
      )
    }
  }

  return {
    branch,
    localHead,
    sourceRepository,
    targetRepository,
    releaseToken,
    version: packageJson.version,
  }
}

async function run(options) {
  assertMacPackagingHost()
  const context = await preflight({ requirePublishConfig: !options.dryRun })
  console.log(
    `preflight ok: ${context.sourceRepository}@${context.localHead.slice(0, 12)}${context.targetRepository ? ` -> ${context.targetRepository}` : ' (build-only dry-run)'}`
  )
  console.log(`Desktop version: ${context.version}; no version bump was performed.`)
  if (options.checkOnly) return context

  await stageMacReleaseCandidates({
    channel: options.channel,
    dryRun: options.dryRun,
    sourceRepository: context.sourceRepository,
    sourceCommit: context.localHead,
    targetRepository: context.targetRepository ?? '',
    releaseToken: context.releaseToken,
    replaceExisting: options.replaceExisting,
    runCommand: inheritedCommand,
  })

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
    '-f',
    `replace_existing=${dispatchInputs.replace_existing}`,
  ])
  console.log(
    `dispatched Windows/Linux Release Candidates (${options.channel}${options.dryRun ? ', dry-run' : ''})`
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
