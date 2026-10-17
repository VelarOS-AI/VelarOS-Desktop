#!/usr/bin/env node
// 用途：在 Apple Silicon 本机或 Actions runner 完成 Desktop 构建、公证与候选发布。
import { execFile, spawn } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

import ts from 'typescript'

import { resolveGeneratedPath } from '../generatedPaths.mjs'
import { parseCatalogVerificationConfig } from './planReleaseBuilds.mjs'
import { verifyPlatformSnapshot, verifyPlatformSnapshotLock } from './platformSnapshot.mjs'
import { assertMacPackagingHost, stageMacReleaseCandidates } from './stageMacReleaseCandidates.mjs'

const execFileAsync = promisify(execFile)
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const allowedChannels = new Set(['stable', 'canary'])
const repositoryPattern = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/u
const defaultReleaseRepository = 'VelarOS-AI/VelarOS-Releases'
const signingKeychainAccount = 'mac-local-release'
const signingKeychainServices = Object.freeze({
  keyId: 'com.velaros.release.attestation.key-id',
  privateKey: 'com.velaros.release.attestation.private-key',
  publicKey: 'com.velaros.release.attestation.public-key',
})
const defaultCatalogPath = resolveGeneratedPath(
  repoRoot,
  'releaseMetadata',
  'candidate-catalog.json'
)

function parseArguments(argv) {
  const options = {
    channel: 'stable',
    dryRun: false,
    checkOnly: false,
    stageOnly: false,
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
    if (argument === '--stage-only') {
      options.stageOnly = true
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
    if (argument !== '--channel') throw new Error('未知参数：' + argument)
    const value = argv[index + 1]
    if (!value) throw new Error('--channel 缺少参数值')
    options.channel = value
    index += 1
  }
  if (!allowedChannels.has(options.channel)) {
    throw new Error('--channel 只支持 ' + [...allowedChannels].join(' / '))
  }
  return options
}

function printHelp() {
  console.log(
    [
      '用法：',
      '  bun run release --channel stable',
      '  bun run release --channel canary --dry-run',
      '  bun run release --check-only',
      '',
      '说明：',
      '  当前入口只在 Apple Silicon Mac 上构建并上传 darwin-arm64 资产，不触发 GitHub Actions。',
      '  catalog 签名密钥默认从 macOS Keychain 的 mac-local-release 条目读取。',
      '  Release API 使用 VELAROS_RELEASE_REPO_TOKEN 或当前 gh auth token。',
      '  --dry-run          本机完整构建和验证 macOS，不上传',
      '  --check-only       只检查 Git、GitHub、Apple 公证 profile 和本机 catalog 签名配置',
      '  --stage-only       上传 macOS staged 资产，等待三平台协调器汇总 catalog',
      '  --replace-existing 仅用于修复同版本 Desktop 坏包',
    ].join('\n')
  )
}

async function command(executable, args, { environment = process.env } = {}) {
  try {
    const result = await execFileAsync(executable, args, {
      cwd: repoRoot,
      env: environment,
      maxBuffer: 10 * 1024 * 1024,
    })
    return result.stdout.trim()
  } catch (error) {
    const detail = String(error?.stderr ?? error?.message ?? error).trim()
    throw new Error(executable + ' ' + args.join(' ') + ' 失败' + (detail ? '：' + detail : ''))
  }
}

async function inheritedCommand(executable, args, options = {}) {
  await new Promise((resolveCommand, rejectCommand) => {
    const child = spawn(executable, args, {
      cwd: repoRoot,
      env: { ...process.env, ...options.env },
      stdio: 'inherit',
    })
    child.on('error', rejectCommand)
    child.on('exit', (code, signal) => {
      if (code === 0) {
        resolveCommand()
        return
      }
      rejectCommand(
        new Error(
          executable +
            ' ' +
            args.join(' ') +
            ' ' +
            (signal ? '收到 ' + signal : '退出码 ' + String(code))
        )
      )
    })
  })
}

function configureNotaryProfile(environment = process.env) {
  const profile = environment.APPLE_KEYCHAIN_PROFILE?.trim() || 'velaros-notary'
  environment.APPLE_KEYCHAIN_PROFILE = profile
  return profile
}

async function loadLocalCatalogSigning({ environment = process.env, execute = command } = {}) {
  let privateKeyBase64 = environment.VELAROS_RELEASE_ATTESTATION_PRIVATE_KEY?.trim() ?? ''
  let keyId = environment.VELAROS_RELEASE_ATTESTATION_KEY_ID?.trim() ?? ''
  let publicKeys = environment.VELAROS_RELEASE_ATTESTATION_PUBLIC_KEYS?.trim() ?? ''
  if (Boolean(privateKeyBase64) !== Boolean(keyId)) {
    throw new Error('本机 catalog attestation 环境变量必须同时提供 private key 与 key id')
  }
  if (!privateKeyBase64) {
    const keychainPath = environment.VELAROS_RELEASE_KEYCHAIN_PATH?.trim() ?? ''
    const readKeychainEntry = (service) =>
      execute(
        'security',
        [
          'find-generic-password',
          '-a',
          signingKeychainAccount,
          '-s',
          service,
          '-w',
          ...(keychainPath ? [keychainPath] : []),
        ],
        { environment }
      )
    ;[keyId, privateKeyBase64] = await Promise.all([
      readKeychainEntry(signingKeychainServices.keyId),
      readKeychainEntry(signingKeychainServices.privateKey),
    ])
    const publicKey = await readKeychainEntry(signingKeychainServices.publicKey)
    publicKeys = keyId + ':' + publicKey
  }
  const verification = parseCatalogVerificationConfig({
    privateKeyBase64,
    keyId,
    publicKeys,
  })
  // 这组变量会展开到子进程环境之上：没有公钥时不写这个键，免得盖掉继承来的值。
  const signingEnvironment = {
    VELAROS_RELEASE_ATTESTATION_PRIVATE_KEY: privateKeyBase64,
    VELAROS_RELEASE_ATTESTATION_KEY_ID: keyId,
  }
  if (publicKeys) signingEnvironment.VELAROS_RELEASE_ATTESTATION_PUBLIC_KEYS = publicKeys
  return { verification, environment: signingEnvironment }
}

async function preflight({
  requirePublishConfig = true,
  execute = command,
  environment = process.env,
} = {}) {
  const packageJson = JSON.parse(await readFile(resolve(repoRoot, 'package.json'), 'utf8'))
  if (
    typeof packageJson.version !== 'string' ||
    !/^[0-9][0-9A-Za-z.+_-]*$/u.test(packageJson.version)
  ) {
    throw new Error('package.json version 无效；脚本不会自动提升版本')
  }

  const status = await execute('git', ['status', '--porcelain=v1', '--untracked-files=all'], {
    environment,
  })
  if (status) throw new Error('工作区不干净；请先明确提交当前版本')
  const snapshot = await verifyPlatformSnapshot(repoRoot)
  const lockfile = ts.parseConfigFileTextToJson(
    'bun.lock',
    await readFile(resolve(repoRoot, 'bun.lock'), 'utf8')
  )
  if (lockfile.error) throw new Error('bun.lock 无法解析')
  verifyPlatformSnapshotLock(snapshot, lockfile.config)

  const { branch, localHead } = await verifyReleaseSource({ execute, environment })

  await execute('gh', ['auth', 'status'], { environment })
  const sourceRepository = await execute(
    'gh',
    ['repo', 'view', '--json', 'nameWithOwner', '--jq', '.nameWithOwner'],
    { environment }
  )
  if (!repositoryPattern.test(sourceRepository)) throw new Error('无法确定 GitHub 源仓库')
  if (environment.GITHUB_ACTIONS === 'true' && sourceRepository !== environment.GITHUB_REPOSITORY) {
    throw new Error('Actions checkout 与触发发布的源仓库不一致')
  }

  let targetRepository = ''
  let releaseToken = ''
  let catalogSigning = null
  if (requirePublishConfig) {
    targetRepository = environment.VELAROS_RELEASE_REPOSITORY?.trim() || defaultReleaseRepository
    if (!repositoryPattern.test(targetRepository)) {
      throw new Error('本机 VELAROS_RELEASE_REPOSITORY 未配置为 owner/repository')
    }
    releaseToken =
      environment.VELAROS_RELEASE_REPO_TOKEN?.trim() ||
      (await execute('gh', ['auth', 'token'], { environment })).trim()
    if (!releaseToken) throw new Error('缺少可写 Release 仓库的凭据')
    const visibility = await execute(
      'gh',
      ['repo', 'view', targetRepository, '--json', 'visibility', '--jq', '.visibility'],
      { environment: { ...environment, GH_TOKEN: releaseToken } }
    )
    if (visibility !== 'PUBLIC') throw new Error('目标仓库 ' + targetRepository + ' 不是 PUBLIC')
    catalogSigning = await loadLocalCatalogSigning({ environment, execute })
  }

  return {
    branch,
    localHead,
    sourceRepository,
    targetRepository,
    releaseToken,
    catalogSigning,
    version: packageJson.version,
  }
}

async function verifyReleaseSource({ execute = command, environment = process.env } = {}) {
  const localHead = await execute('git', ['rev-parse', 'HEAD'], { environment })
  if (environment.GITHUB_ACTIONS === 'true') {
    if (
      environment.GITHUB_EVENT_NAME !== 'workflow_dispatch' ||
      !repositoryPattern.test(environment.GITHUB_REPOSITORY ?? '') ||
      !/^refs\/(?:heads|tags)\/.+/u.test(environment.GITHUB_REF ?? '') ||
      !/^[a-f0-9]{40}$/u.test(environment.GITHUB_SHA ?? '') ||
      localHead !== environment.GITHUB_SHA
    ) {
      throw new Error('Actions 发布必须来自手动触发事件，并 checkout 该事件的固定 source commit')
    }
    return { branch: environment.GITHUB_REF, localHead }
  }
  const branch = await execute('git', ['symbolic-ref', '--quiet', '--short', 'HEAD'], {
    environment,
  })
  await execute('git', ['fetch', '--quiet'], { environment })
  const upstreamHead = await execute('git', ['rev-parse', '@{upstream}'], { environment })
  if (localHead !== upstreamHead) {
    throw new Error('当前提交与 upstream 不一致；请先 push，再生成公开候选')
  }
  return { branch, localHead }
}

async function finalizeLocalCatalog({ context, channel, replaceExisting, runCommand }) {
  const args = [
    'scripts/publishing/publishReleaseCandidates.mjs',
    '--finalize-staged',
    '--catalog',
    defaultCatalogPath,
    '--channel',
    channel,
    '--source-commit',
    context.localHead,
    '--source-repository',
    context.sourceRepository,
    '--repository',
    context.targetRepository,
  ]
  if (replaceExisting) args.push('--replace-existing')
  await runCommand('node', args, {
    env: {
      VELAROS_RELEASE_REPOSITORY: context.targetRepository,
      VELAROS_RELEASE_REPO_TOKEN: context.releaseToken,
      ...context.catalogSigning.environment,
    },
  })
}

async function run(
  options,
  {
    runPreflight = preflight,
    stageMac = stageMacReleaseCandidates,
    runCommand = inheritedCommand,
  } = {}
) {
  assertMacPackagingHost()
  const context = await runPreflight({ requirePublishConfig: !options.dryRun })
  const notaryProfile = configureNotaryProfile()
  console.log(
    'local release preflight ok: ' + context.sourceRepository + '@' + context.localHead.slice(0, 12)
  )
  console.log('Desktop version: ' + context.version + '; platform: darwin-arm64')
  console.log('Apple notarization profile: ' + notaryProfile)
  if (options.checkOnly) return context

  const stage = await stageMac({
    channel: options.channel,
    dryRun: options.dryRun,
    sourceRepository: context.sourceRepository,
    sourceCommit: context.localHead,
    targetRepository: context.targetRepository,
    releaseToken: context.releaseToken,
    replaceExisting: options.replaceExisting,
    catalogVerification: context.catalogSigning?.verification,
    runCommand,
  })
  if (options.dryRun || options.stageOnly) return { ...context, stage }

  await finalizeLocalCatalog({
    context,
    channel: options.channel,
    replaceExisting: options.replaceExisting,
    runCommand,
  })
  console.log(
    'local darwin-arm64 candidate finalized: desktop-v' +
      context.version +
      ' (' +
      options.channel +
      ')'
  )
  return { ...context, stage }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try {
    const options = parseArguments(process.argv.slice(2))
    if (options.help) printHelp()
    else await run(options)
  } catch (error) {
    console.error('✗ ' + (error instanceof Error ? error.message : String(error)))
    process.exitCode = 1
  }
}

export { loadLocalCatalogSigning, parseArguments, preflight, run, verifyReleaseSource }
