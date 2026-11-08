import { codeStyleChecks } from '../../engine/checks/code-style/index'
import type { Check } from '../../engine/index'

import { canonicalUnknownJsonRecord } from './canonicalUnknownJsonRecord'
import { forbidIsZhLocaleCopyTernary } from './forbidIsZhLocaleCopyTernary'
import { forbidPrimitiveWrappers } from './forbidPrimitiveWrappers'
import { preferAppErrorMessage } from './preferAppErrorMessage'

/**
 * VelarOS 专属的 code-style 检查：判据认识本产品的概念（渲染层与主进程的转换写法、core 的 JSON 读取器、
 * i18n 字典、AppError）。语言级通用规则在本包的 `src/engine/checks/code-style` 维护。
 * 扫描面坐标由 plugin defaults 注入（见 `src/index.ts` 的 `createCodeStyleDefaults`）。
 */
const velarosProjectCodeStyleChecks: readonly Check[] = [
  forbidPrimitiveWrappers,
  canonicalUnknownJsonRecord,
  forbidIsZhLocaleCopyTernary,
  preferAppErrorMessage,
]

/** 本仓实际启用的全部 code-style 检查 = 语言级通用族 + VelarOS 专属族。 */
const velarosCodeStyleChecks: readonly Check[] = [
  ...codeStyleChecks,
  ...velarosProjectCodeStyleChecks,
]

export {
  canonicalUnknownJsonRecord,
  forbidIsZhLocaleCopyTernary,
  forbidPrimitiveWrappers,
  preferAppErrorMessage,
  velarosCodeStyleChecks,
  velarosProjectCodeStyleChecks,
}
