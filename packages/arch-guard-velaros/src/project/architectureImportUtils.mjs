// 项目检查共用的 import 提取与别名解析。
import { dirname, resolve } from 'node:path'

import { resolveSourceAlias } from './architectureAliases.mjs'
import { stripCodeComments } from './architectureFileUtils.mjs'

function resolveImport(fromFile, specifier, aliases) {
  if (specifier.startsWith('.')) return resolve(dirname(fromFile), specifier)
  return resolveSourceAlias(aliases, specifier)
}

function extractImports(source) {
  // 先剥注释——否则 JSDoc 里的 `import '@shared/foo'` 字面量会被误当成真 import。
  const codeOnly = stripCodeComments(source)
  const patterns = [/from\s+['"]([^'"]+)['"]/g, /import\s+['"]([^'"]+)['"]/g]

  const imports = []
  for (const pattern of patterns) {
    for (const match of codeOnly.matchAll(pattern)) {
      imports.push(match[1])
    }
  }

  return [...new Set(imports)]
}

export { extractImports, resolveImport }
