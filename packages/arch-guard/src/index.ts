/**
 * @velaros/arch-guard 主入口。
 *
 * 该 barrel 故意只暴露"必须的公共 API"：
 * - 构造 check / plugin / config 的工厂函数与类型
 * - Runner 主调度入口
 * - Severity / Violation / Report 等核心结果模型
 *
 * 内置规则套件和 reporter 通过专门子入口按需 import，避免被不需要的项目拉进来：
 *   `@velaros/arch-guard/checks/imports`
 *   `@velaros/arch-guard/checks/packages`
 *   `@velaros/arch-guard/checks/i18n`
 *   `@velaros/arch-guard/checks/docs`
 *   `@velaros/arch-guard/checks/code-style`
 *   `@velaros/arch-guard/checks/comments`
 *   `@velaros/arch-guard/checks/duplication`
 *   `@velaros/arch-guard/reporters`
 *   `@velaros/arch-guard/utils`
 *   `@velaros/arch-guard/config`
 *   `@velaros/arch-guard/core`
 */
export { defineConfig } from './config/defineConfig'
export type { LoadConfigOptions } from './config/loadConfig'
export { loadConfig } from './config/loadConfig'
export type { ResolvedConfig, RuleOverride, UserConfig } from './config/types'
export type { BaselineEntry, BaselineFile } from './core/baseline'
export { Baseline, loadBaselineFile, writeBaselineFile } from './core/baseline'
export type {
  Check,
  CheckAppliesTo,
  CheckInput,
  CheckRunContext,
  CheckRunner,
} from './core/defineCheck'
export { defineCheck, isCheck } from './core/defineCheck'
export type { Plugin, PluginInput, PluginValidateContext } from './core/definePlugin'
export { definePlugin } from './core/definePlugin'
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
export { resolveBaselinePath, runArchGuard } from './core/runner'
export type { SeverityLevel } from './core/severity'
export { coerceSeverity, isFailingSeverity, maxSeverity } from './core/severity'
export type { Violation, ViolationInput } from './core/violation'
export { computeFingerprint, violationKey } from './core/violation'
export {
  applyInlineSuspendMarkers,
  ARCH_GUARD_SUSPEND_ALL,
  ARCH_GUARD_SUSPEND_FILE,
  ARCH_GUARD_SUSPEND_LINE,
} from './core/inlineSuspendMarkers'
