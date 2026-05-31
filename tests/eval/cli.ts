import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import type { EvalProvider, EvalRunMode, EvalRunReport, EvalRunStatus } from './support'
import { EvalInfraError, loadManifest, resolveRealProvider, runEval } from './support'

const here = dirname(fileURLToPath(import.meta.url))

/**
 * 真模型 eval CLI 入口。
 *
 * 用法：
 *   bun tests/eval/cli.ts --dry-run     仅估算预算，不调用模型、不需同意。
 *   bun tests/eval/cli.ts --real        真跑（deny-by-default：需 VELAROS_EVAL_ENABLED + 同意闸门）。
 *
 * 退出码（非阻塞设计：CI workflow 用 continue-on-error，仅供可见性）：
 *   0 = passed / dry-run / skipped（未花钱）
 *   1 = infra-error（provisioning / 网关 / 预算闸门）
 *   2 = regressed（真实质量回退）
 */
function exitCodeForStatus(status: EvalRunStatus): number {
  switch (status) {
    case 'infra-error':
      return 1
    case 'regressed':
      return 2
    default:
      return 0
  }
}

function printReport(report: EvalRunReport): void {
  console.info('—— VelarOS Agent Eval ——')
  console.info(`manifest:        ${report.manifest}`)
  console.info(`mode:            ${report.mode}`)
  console.info(`provider:        ${report.providerId}`)
  console.info(`status:          ${report.status}`)
  console.info(`estimatedMax:    ${report.estimatedMaxTokens} tokens`)
  console.info(`consumed:        ${report.consumedTokens} tokens`)
  console.info(`duration:        ${report.durationMs}ms`)
  if (report.skippedReason) {
    console.info(`reason:          ${report.skippedReason}`)
  }
  for (const outcome of report.outcomes) {
    const mark = outcome.passed ? 'PASS' : 'FAIL'
    console.info(`  [${mark}] ${outcome.caseId}`)
    for (const failure of outcome.failures) {
      console.info(`         - ${failure}`)
    }
  }
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2)
  const mode: EvalRunMode = argv.includes('--real') ? 'real' : 'dry-run'

  const manifest = loadManifest(join(here, 'manifests', 'smoke.manifest.json'))

  let provider: EvalProvider
  try {
    provider = resolveRealProvider(process.env)
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
    return
  }

  const recordCassettePath =
    process.env.VELAROS_EVAL_RECORD === 'true'
      ? join(here, 'cassettes', `${manifest.name}.cassette.json`)
      : undefined

  const report = await runEval({
    manifest,
    provider,
    mode,
    env: process.env,
    argv,
    recordCassettePath,
  })

  printReport(report)
  process.exitCode = exitCodeForStatus(report.status)
}

void main().catch((error: unknown) => {
  const message =
    error instanceof EvalInfraError
      ? error.message
      : error instanceof Error
        ? error.message
        : String(error)
  console.error(`eval CLI 未预期错误：${message}`)
  process.exitCode = 1
})
