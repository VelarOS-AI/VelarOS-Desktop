/**
 * @velaros/arch-guard 主入口。
 *
 * 该 barrel 故意只暴露"必须的公共 API"：
 * - 构造 check / plugin / config 的工厂函数与类型
 * - Runner 主调度入口
 * - Severity / Violation / Report 等核心结果模型
 *
 * 通用内置规则和 reporter 通过专门子入口按需 import，避免被不需要的项目拉进来：
 *   `@velaros/arch-guard/checks/duplication`
 *   `@velaros/arch-guard/reporters`
 *   `@velaros/arch-guard/utils`
 *   `@velaros/arch-guard/config`
 *   `@velaros/arch-guard/core`
 */
export { defineConfig } from './config/defineConfig'
export type { LoadConfigOptions } from './config/loadConfig'
export { loadConfig } from './config/loadConfig'
export type { FileScopeConfig, ResolvedConfig, RuleOverride, UserConfig } from './config/types'
export type { BaselineEntry, BaselineFile } from './core/baseline'
export {
  Baseline,
  loadBaselineFile,
  writeBaselineEntriesFile,
  writeBaselineFile,
} from './core/baseline'
export type {
  Check,
  CheckAppliesTo,
  CheckInput,
  CheckRunContext,
  CheckRunner,
} from './core/defineCheck'
export { defineCheck, isCheck } from './core/defineCheck'
export type { FixContext, TextReplacementOptions, TextReplacementRange } from './core/fixContext'
export { createFixContext } from './core/fixContext'
export type { Plugin, PluginInput, PluginValidateContext } from './core/definePlugin'
export { definePlugin } from './core/definePlugin'
export {
  applyInlineSuspendMarkers,
  ARCH_GUARD_SUSPEND_ALL,
  ARCH_GUARD_SUSPEND_FILE,
  ARCH_GUARD_SUSPEND_LINE,
} from './core/inlineSuspendMarkers'
export type { ArchGuardLogger, LogLevel } from './core/logger'
export { createLogger } from './core/logger'
export type { ReportSummary } from './core/report'
export {
  CheckReport,
  CheckReportSection,
  ReportAggregate,
  resolveSeverityOverride,
} from './core/report'
export type { RunOptions, RunResult } from './core/runner'
export { collectAllChecks, effectiveSeverity, resolveBaselinePath, runArchGuard } from './core/runner'
export type { SeverityLevel } from './core/severity'
export { coerceSeverity, isFailingSeverity, maxSeverity } from './core/severity'
export type { Violation, ViolationInput } from './core/violation'
export { computeFingerprint, violationKey } from './core/violation'
