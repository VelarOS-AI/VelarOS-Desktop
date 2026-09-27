// 用途：从 tsconfig 的 paths 读出本仓的源码别名，给 Vite 配置与门禁共用——别名只在 tsconfig 里定义一次。

import { dirname, resolve } from 'node:path'

import ts from 'typescript'

/** 指向本仓源码（src/ 或 packages/<包>/src）的才算别名；指向 node_modules 的是类型钉子，不算。 */
const SourceTargetPattern = /^(?:src|packages\/[^/]+\/src)(?:\/|$)/u

/**
 * 读一份 tsconfig（含 extends）里的源码别名。`@/*` 这类带通配的记成目录别名，`@velaros/ipc` 这类精确名记成文件别名。
 *
 * @param {string} tsconfigPath
 * @returns {Array<{ specifier: string, wildcard: boolean, target: string }>} target 是仓库内的绝对路径（通配的去掉了末尾的 `/*`）
 */
function readSourceAliases(tsconfigPath) {
  const absolutePath = resolve(tsconfigPath)
  const { config, error } = ts.readConfigFile(absolutePath, ts.sys.readFile)
  if (error) throw new Error(ts.flattenDiagnosticMessageText(error.messageText, '\n'))
  const { options } = ts.parseJsonConfigFileContent(config, ts.sys, dirname(absolutePath))
  const basePath = options.pathsBasePath ?? dirname(absolutePath)
  const aliases = []
  for (const [key, [target] = []] of Object.entries(options.paths ?? {})) {
    if (!target) continue
    const relativeTarget = target.replace(/^\.\//u, '')
    if (!SourceTargetPattern.test(relativeTarget)) continue
    const wildcard = key.endsWith('/*')
    aliases.push({
      specifier: wildcard ? key.slice(0, -2) : key,
      wildcard,
      target: resolve(basePath, wildcard ? relativeTarget.slice(0, -2) : relativeTarget),
    })
  }
  return aliases
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
}

/** 换成 Vite 的 resolve.alias：精确名只匹配自己，目录别名匹配 `名/…`。 */
function toViteAliases(aliases) {
  return aliases.map(({ specifier, wildcard, target }) =>
    wildcard
      ? { find: new RegExp(`^${escapeRegExp(specifier)}/(.+)$`, 'u'), replacement: `${target}/$1` }
      : { find: new RegExp(`^${escapeRegExp(specifier)}$`, 'u'), replacement: target }
  )
}

export { readSourceAliases, toViteAliases }
