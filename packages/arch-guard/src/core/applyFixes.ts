import type { ResolvedConfig } from '../config/types'
import type { FixContext } from './fixContext'
import type { ReportAggregate } from './report'
import type { ArchGuardLogger } from './logger'
import type { Violation } from './violation'

/** CLI `fix` 优先于配置文件 `config.fix`；`undefined` 表示沿用配置。 */
function resolveFixEnabled(cliFix: boolean | undefined, config: ResolvedConfig): boolean {
  if (cliFix === false) return false
  if (cliFix === true) return true
  return config.fix ?? false
}

function isFixAllowedForCheck(checkId: string, config: ResolvedConfig): boolean {
  const rule = config.rules?.[checkId]
  if (typeof rule === 'object' && rule !== null && 'fix' in rule) {
    const fix = (rule as { fix?: boolean }).fix
    if (fix === false) return false
  }
  return true
}

function collectFixableViolations(
  aggregate: ReportAggregate,
  config: ResolvedConfig,
  globalFix: boolean
): Violation[] {
  if (!globalFix) return []
  const out: Violation[] = []
  for (const violation of aggregate.allViolations) {
    if (!violation.applyFix) continue
    if (!isFixAllowedForCheck(violation.checkId, config)) continue
    out.push(violation)
  }
  return out
}

/**
 * 同一文件内先处理较大行号，降低删行类修复对后续行号的干扰。
 */
function sortViolationsForFixOrder(violations: readonly Violation[]): Violation[] {
  const withFile = violations.filter((v): v is Violation & { file: string } => Boolean(v.file))
  const grouped = new Map<string, Violation[]>()
  for (const violation of withFile) {
    const list = grouped.get(violation.file) ?? []
    list.push(violation)
    grouped.set(violation.file, list)
  }
  const result: Violation[] = []
  for (const list of grouped.values()) {
    list.sort((a, b) => (b.line ?? 0) - (a.line ?? 0))
    result.push(...list)
  }
  return result
}

async function applyScheduledFixes(
  violations: readonly Violation[],
  ctx: FixContext,
  log: ArchGuardLogger
): Promise<number> {
  let applied = 0
  for (const violation of sortViolationsForFixOrder(violations)) {
    const fixer = violation.applyFix
    if (!fixer) continue
    try {
      await fixer(ctx)
      applied += 1
      log.info(
        `arch-guard: applied fix for ${violation.ruleId} (${violation.file ?? '?'}:${violation.line ?? '?'})`
      )
    } catch (error) {
      log.warn(
        `arch-guard: fix failed for ${violation.ruleId} (${violation.file ?? '?'}): ${
          error instanceof Error ? error.message : String(error)
        }`
      )
    }
  }
  return applied
}

export { applyScheduledFixes, collectFixableViolations, resolveFixEnabled }
