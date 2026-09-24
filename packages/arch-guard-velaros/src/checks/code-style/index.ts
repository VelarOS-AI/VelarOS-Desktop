import type { Check } from '@velaros-ai/arch-guard'
import { codeStyleChecks } from '@velaros-ai/arch-guard/checks/code-style'

import { canonicalCoercion } from './canonicalCoercion'
import { canonicalUnknownJsonRecord } from './canonicalUnknownJsonRecord'
import { forbidIsZhLocaleCopyTernary } from './forbidIsZhLocaleCopyTernary'
import { preferAppErrorMessage } from './preferAppErrorMessage'

/**
 * VelarOS 专属的 code-style 检查：判据认识本产品的概念（渲染层与主进程的转换写法、core 的 JSON 读取器、
 * i18n 字典、AppError），因此留在本仓插件里。语言级通用规则在公开包
 * `@velaros-ai/arch-guard/checks/code-style`，本仓不留副本。
 * 扫描面坐标由 plugin defaults 注入（见 `src/index.ts` 的 `createCodeStyleDefaults`）。
 */
const velarosProjectCodeStyleChecks: readonly Check[] = [
  canonicalCoercion,
  canonicalUnknownJsonRecord,
  forbidIsZhLocaleCopyTernary,
  preferAppErrorMessage,
]

/** 本仓实际启用的全部 code-style 检查 = 公开通用族 + VelarOS 专属族。 */
const velarosCodeStyleChecks: readonly Check[] = [
  ...codeStyleChecks,
  ...velarosProjectCodeStyleChecks,
]

export {
  canonicalCoercion,
  canonicalUnknownJsonRecord,
  forbidIsZhLocaleCopyTernary,
  preferAppErrorMessage,
  velarosCodeStyleChecks,
  velarosProjectCodeStyleChecks,
}
