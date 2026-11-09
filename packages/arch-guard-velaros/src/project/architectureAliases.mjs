// 别名只读本次运行的 tsconfig；共享缓存也归本次运行，不依赖模块或进程环境。
import { relative, resolve } from 'node:path'

import { readSourceAliases } from '../../../../scripts/build/sourceAliases.mjs'

/** 目录别名的长前缀在前，保持与既有项目检查相同的匹配口径。 */
function readProjectSourceAliases(context) {
  return context.cache.memo('velaros:source-aliases', () =>
    readSourceAliases(resolve(context.rootDir, 'tsconfig.json'))
      .filter((alias) => alias.wildcard)
      .sort((left, right) => right.specifier.length - left.specifier.length)
  )
}

function matchesAlias(alias, specifier) {
  return specifier === alias.specifier || specifier.startsWith(`${alias.specifier}/`)
}

/** 别名解析成仓库内绝对路径；不是本仓别名返回 null。 */
function resolveSourceAlias(aliases, specifier) {
  const alias = aliases.find((candidate) => matchesAlias(candidate, specifier))
  if (!alias) return null
  return specifier === alias.specifier
    ? alias.target
    : resolve(alias.target, specifier.slice(alias.specifier.length + 1))
}

function isAppSourceAliasImport(rootDir, aliases, specifier) {
  return aliases.some(
    (alias) => relative(rootDir, alias.target).startsWith('src') && matchesAlias(alias, specifier)
  )
}

/** arch-guard 核心的别名表格式：prefix 不带 `/`，target 相对仓库根。 */
function toArchGuardAliases(rootDir, aliases) {
  return aliases.map((alias) => ({
    prefix: alias.specifier,
    target: relative(rootDir, alias.target),
  }))
}

export { isAppSourceAliasImport, readProjectSourceAliases, resolveSourceAlias, toArchGuardAliases }
