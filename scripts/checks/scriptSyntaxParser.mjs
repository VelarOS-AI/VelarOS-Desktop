// 用途：使用 Babel 纯解析 JS/MJS/TS/TSX 脚本，并返回包含 ECMAScript early errors 的定位诊断。
import { extname } from 'node:path'

import { parseSync } from '@babel/core'

const SUPPORTED_EXTENSIONS = new Set(['.js', '.mjs', '.ts', '.tsx'])

function parserPlugins(extension) {
  if (extension === '.ts') return ['typescript']
  if (extension === '.tsx') return ['typescript', 'jsx']
  return []
}

function parseScriptSyntax(filePath, source) {
  const extension = extname(filePath).toLowerCase()
  if (!SUPPORTED_EXTENSIONS.has(extension)) {
    throw new Error(`不支持的脚本扩展名：${extension || '(none)'}`)
  }

  try {
    parseSync(source, {
      filename: filePath,
      sourceType: extension === '.mjs' ? 'module' : 'unambiguous',
      babelrc: false,
      configFile: false,
      parserOpts: { plugins: parserPlugins(extension) },
    })
    return []
  } catch (error) {
    const location = error && typeof error === 'object' ? error.loc : null
    const rawMessage = error instanceof Error ? error.message : String(error)
    const firstLine = rawMessage.split('\n')[0]
    const pathPrefix = `${filePath}: `
    return [
      {
        line: location?.line ?? 1,
        column: (location?.column ?? 0) + 1,
        message: firstLine.startsWith(pathPrefix) ? firstLine.slice(pathPrefix.length) : firstLine,
      },
    ]
  }
}

export { parseScriptSyntax }
