/**
 * 内置规则总入口。
 *
 * 该 barrel 不强制激活任何规则；要按需启用，请通过 plugin 或 user config 注册：
 *
 * ```ts
 * import { importsChecks } from '@velaros/arch-guard/checks/imports'
 * import { definePlugin } from '@velaros/arch-guard'
 *
 * export default definePlugin({ name: 'my-plugin', checks: importsChecks })
 * ```
 *
 * 也可以直接 import 单条规则：
 *
 * ```ts
 * import { layerBoundaries } from '@velaros/arch-guard/checks/imports'
 * ```
 */
export { codeStyleChecks } from './code-style'
export { commentsChecks } from './comments'
export { docsChecks } from './docs'
export { duplicationChecks } from './duplication'
export { i18nChecks } from './i18n'
export { importsChecks } from './imports'
export { packagesChecks } from './packages'
