// 本仓的源码别名（@/、@main/、@shared/ …）只在根 tsconfig.json 的 paths 里定义，读法与 Vite 配置共用
// scripts/build/sourceAliases.mjs；插件的分层检查、import 解析与包边界都从这里取，不再各写一份。
import { relative, resolve } from 'node:path'

import { readSourceAliases } from '../../../../scripts/build/sourceAliases.mjs'

import { ROOT_DIR } from './architecturePaths.mjs'

/** 目录别名（tsconfig 里带 `/*` 的那些），长前缀在前：`@shared` 要先于 `@` 匹配。 */
const SOURCE_ALIASES = readSourceAliases(resolve(ROOT_DIR, 'tsconfig.json'))
  .filter((alias) => alias.wildcard)
  .sort((left, right) => right.specifier.length - left.specifier.length)

/** 指向应用源码（src/）的别名：workspace 包自己的源码不得借用。 */
const APP_SOURCE_ALIASES = SOURCE_ALIASES.filter((alias) =>
  relative(ROOT_DIR, alias.target).startsWith('src')
)

function matchesAlias(alias, specifier) {
  return specifier === alias.specifier || specifier.startsWith(`${alias.specifier}/`)
}

/** 别名解析成仓库内绝对路径；不是本仓别名返回 null。 */
function resolveSourceAlias(specifier) {
  const alias = SOURCE_ALIASES.find((candidate) => matchesAlias(candidate, specifier))
  if (!alias) return null
  return specifier === alias.specifier
    ? alias.target
    : resolve(alias.target, specifier.slice(alias.specifier.length + 1))
}

function isAppSourceAliasImport(specifier) {
  return APP_SOURCE_ALIASES.some((alias) => matchesAlias(alias, specifier))
}

/** arch-guard 核心的别名表格式：prefix 不带 `/`，target 相对仓库根。 */
function toArchGuardAliases() {
  return SOURCE_ALIASES.map((alias) => ({
    prefix: alias.specifier,
    target: relative(ROOT_DIR, alias.target),
  }))
}

export { isAppSourceAliasImport, resolveSourceAlias, toArchGuardAliases }
