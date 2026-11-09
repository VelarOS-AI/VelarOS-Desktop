// 用途：为分组 typed lint 保留声明文件与真实全局增强，不把源码模板或模块私有声明扩成公共根。
import { readFileSync } from 'node:fs'

import ts from 'typescript'

function hasGlobalAugmentation(node) {
  if (ts.isModuleDeclaration(node) && (node.flags & ts.NodeFlags.GlobalAugmentation) !== 0)
    return true
  return ts.forEachChild(node, hasGlobalAugmentation)
}

export function collectLintGlobalDeclarations(fileNames) {
  return fileNames.filter((path) => {
    if (path.endsWith('.d.ts')) return true
    const source = readFileSync(path, 'utf8')
    // 只减少纯解析次数；是否进入公共根仍由 TypeScript AST 决定。
    if (!/\bdeclare\b/u.test(source)) return false
    return Boolean(
      hasGlobalAugmentation(ts.createSourceFile(path, source, ts.ScriptTarget.Latest, false))
    )
  })
}
