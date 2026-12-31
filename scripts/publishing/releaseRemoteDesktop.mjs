#!/usr/bin/env node
// 用途：用最新 main 触发远端 Desktop 打包发布；远端只构建上传发布，不重复跑测试。
// 本地测试由开发/发布者在推送前单独执行（bun run check / bun test）。
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

function parseArguments(argv) {
  const options = {
    channel: 'stable',
    platforms: 'all',
    dryRun: false,
    switchCloud: true,
    updatePolicy: 'optional',
    help: false,
  }
  for (const arg of argv) {
    if (arg === '--help' || arg === '-h') options.help = true
    else if (arg === '--dry-run') options.dryRun = true
    else if (arg === '--no-switch') options.switchCloud = false
    else if (arg.startsWith('--channel=')) options.channel = arg.slice(10)
    else if (arg.startsWith('--platforms=')) options.platforms = arg.slice(12)
    else if (arg.startsWith('--update-policy=')) options.updatePolicy = arg.slice(16)
    else throw new Error(`未知参数：${arg}`)
  }
  if (!['stable', 'canary'].includes(options.channel)) throw new Error('channel 只能是 stable 或 canary')
  if (!['all', 'windows', 'macos'].includes(options.platforms))
    throw new Error('platforms 只能是 all、windows 或 macos')
  if (!['optional', 'required'].includes(options.updatePolicy))
    throw new Error('update-policy 只能是 optional 或 required')
  return options
}

const HELP = `用法：node scripts/publishing/releaseRemoteDesktop.mjs [选项]
  --channel=stable|canary        发布通道（默认 stable）
  --platforms=all|windows|macos  发布平台（默认 all）
  --dry-run                      远端只构建不发布
  --no-switch                    远端完成后不自动切换 Cloud 指针
  --update-policy=optional|required  Cloud 更新策略（默认 optional）
说明：
  1. 推送前请在本地跑完测试：bun run check 与相关 bun test。
  2. 请先用推送步骤把本地提交同步到远端 main（git push 等价流程）。
  3. 本命令只触发远端打包发布，完成后自动调用 Cloud 发布命令切换 desktop 与 desktop-lite 指针。`

function gh(args, options = {}) {
  return execFileSync('gh', args, { encoding: 'utf8', ...options }).trim()
}

function repoRoot() {
  return resolve(import.meta.dirname, '..', '..')
}

function assertCleanAndPushed(root) {
  const status = execFileSync('git', ['status', '--porcelain=v1', '--untracked-files=all'], {
    cwd: root,
    encoding: 'utf8',
  }).trim()
  if (status) throw new Error('工作区不干净；请先提交本地改动并推送')
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim()
  const remote = execFileSync('git', ['ls-remote', 'origin', 'refs/heads/main'], {
    cwd: root,
    encoding: 'utf8',
  }).split(/\s+/u)[0]
  if (head !== remote) throw new Error('本地 HEAD 与远端 main 不一致；请先推送最新提交')
  return head
}

function triggerWorkflow(root, options) {
  const args = [
    'workflow',
    'run',
    'release-desktop.yml',
    '--ref',
    'main',
    '-f',
    `channel=${options.channel}`,
    '-f',
    `platforms=${options.platforms}`,
    '-f',
    `dry_run=${options.dryRun}`,
  ]
  execFileSync('gh', args, { cwd: root, stdio: 'inherit' })
}

function waitForRun(root, head, channel) {
  for (;;) {
    const runs = JSON.parse(
      execFileSync(
        'gh',
        [
          'run',
          'list',
          '--workflow',
          'release-desktop.yml',
          '--branch',
          'main',
          '--limit',
          '10',
          '--json',
          'databaseId,headSha,status,conclusion,event,displayTitle,createdAt',
        ],
        { cwd: root, encoding: 'utf8' }
      )
    )
    const match = runs.find(
      (run) => run.headSha === head && run.event === 'workflow_dispatch' && run.displayTitle.includes(channel)
    )
    if (match) return match
    execFileSync('sleep', ['5'])
  }
}

function waitForCompletion(root, runId) {
  for (;;) {
    const run = JSON.parse(
      execFileSync('gh', ['run', 'view', String(runId), '--json', 'status,conclusion,url'], {
        cwd: root,
        encoding: 'utf8',
      })
    )
    if (run.status === 'completed') return run
    execFileSync('sleep', ['15'])
  }
}

function switchCloudPointer(root, version, options) {
  const cloudRoot = process.env.VELAROS_CLOUD_REPO || resolve(root, '..', 'VelarOS-Cloud')
  const script = resolve(cloudRoot, 'scripts/manage-production-software-release.sh')
  const env = { ...process.env }
  if (!env.VELAROS_DEPLOY_CONFIG) env.VELAROS_DEPLOY_CONFIG = '/tmp/velaros-cloud-deploy.env'
  execFileSync(
    'bash',
    [
      script,
      'publish',
      '--product',
      'desktop',
      '--version',
      version,
      '--channel',
      options.channel,
      '--update-policy',
      options.updatePolicy,
      '--skip-sync',
    ],
    { cwd: cloudRoot, env, stdio: 'inherit' }
  )
}

function main() {
  const options = parseArguments(process.argv.slice(2))
  if (options.help) {
    console.log(HELP)
    return
  }
  const root = repoRoot()
  const head = assertCleanAndPushed(root)
  const version = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')).version
  console.log(`触发远端发版：main@${head.slice(0, 12)} channel=${options.channel} platforms=${options.platforms}`)
  if (options.dryRun) console.log('（dry-run：远端仅构建不发布）')
  triggerWorkflow(root, options)
  const run = waitForRun(root, head, options.channel)
  console.log(`工作流已排队：${run.databaseId}`)
  const result = waitForCompletion(root, run.databaseId)
  console.log(`工作流结束：${result.status} ${result.conclusion ?? ''} ${result.url ?? ''}`)
  if (result.conclusion !== 'success') {
    throw new Error(`远端发版未成功（${result.conclusion}），未切换 Cloud 指针`)
  }
  if (options.dryRun || !options.switchCloud) {
    console.log('跳过 Cloud 指针切换。')
    return
  }
  switchCloudPointer(root, version, options)
  console.log(`Cloud 指针已切换：desktop & desktop-lite -> ${version} (${options.channel})`)
}

try {
  main()
} catch (error) {
  console.error('✗ ' + (error instanceof Error ? error.message : String(error)))
  process.exitCode = 1
}
