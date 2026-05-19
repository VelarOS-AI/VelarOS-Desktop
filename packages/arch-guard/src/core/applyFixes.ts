import type { ResolvedConfig } from '../config/types'

import type { FixContext } from './fixContext'
import type { ArchGuardLogger } from './logger'
import type { ReportAggregate } from './report'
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

function fixSortKey(violation: Violation): number {
  if (violation.fixStartOffset !== undefined) {
    return violation.fixStartOffset
  }
  const line = violation.line ?? 0
  const column = violation.column ?? 0
  return line * 1_000_000 + column
}

/** 未声明 {@link Violation.fixPhase} 的修复：排在所有显式阶段之后。 */
const DEFAULT_FIX_PHASE = 1000

/**
 * 同一文件内：先按 {@link Violation.fixPhase} 升序（数值越小越早），
 * 再按 fixStartOffset 降序（靠后的编辑先执行，减少替换错位）。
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
    list.sort((a, b) => {
      const pa = a.fixPhase ?? DEFAULT_FIX_PHASE
      const pb = b.fixPhase ?? DEFAULT_FIX_PHASE
      if (pa !== pb) return pa - pb
      return fixSortKey(b) - fixSortKey(a)
    })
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
