import type { Check } from '@velaros-ai/arch-guard'
import { codeStyleChecks } from '@velaros-ai/arch-guard/checks/code-style'

import { canonicalCoercion } from './canonicalCoercion'
import { canonicalUnknownJsonRecord } from './canonicalUnknownJsonRecord'
import { forbidGlobalThisVelarosGlobals } from './forbidGlobalThisVelarosGlobals'
import { forbidIsZhLocaleCopyTernary } from './forbidIsZhLocaleCopyTernary'
import { forbidManualCoreExtensionsImport } from './forbidManualCoreExtensionsImport'
import { preferAppErrorMessage } from './preferAppErrorMessage'
import { preferToolContextNonNullAssertion } from './preferToolContextNonNullAssertion'

/**
 * VelarOS **专属**的 code-style 检查：判据认识本产品概念（渲染层 barrel、桌面进程入口、
 * 注入式全局、ToolContext 能力面、i18n 字典、前后端分层），因此留在本仓私有插件里。
 *
 * 语言级通用写法规则（缺席值表达、守卫单源、早返 / 表驱动、恒等转发、中文注释…）已劈进公开包
 * `@velaros-ai/arch-guard/checks/code-style`，ids 由 `velaros/code-style/*` 改为 `code-style/*`；
 * **本仓不留副本**，两仓共依同一份判据（docs/code-standard.md §3.7 单源）。
 * 扫描面坐标由 plugin defaults 注入（见 `src/index.ts` 的 `createCodeStyleDefaults`）。
 */
const velarosProjectCodeStyleChecks: readonly Check[] = [
  canonicalCoercion,
  canonicalUnknownJsonRecord,
  forbidGlobalThisVelarosGlobals,
  forbidIsZhLocaleCopyTernary,
  forbidManualCoreExtensionsImport,
  preferAppErrorMessage,
  preferToolContextNonNullAssertion,
]

/** 本仓实际启用的全部 code-style 检查 = 公开通用族 + VelarOS 专属族。 */
const velarosCodeStyleChecks: readonly Check[] = [
  ...codeStyleChecks,
  ...velarosProjectCodeStyleChecks,
]

export {
  canonicalCoercion,
  canonicalUnknownJsonRecord,
  forbidGlobalThisVelarosGlobals,
  forbidIsZhLocaleCopyTernary,
  forbidManualCoreExtensionsImport,
  preferAppErrorMessage,
  preferToolContextNonNullAssertion,
  velarosCodeStyleChecks,
  velarosProjectCodeStyleChecks,
}
