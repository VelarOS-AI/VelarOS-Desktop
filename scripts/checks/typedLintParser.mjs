// 用途：仅为分组 ESLint 自动修复提供随当前源码更新的单个增量类型服务。
import { resolve } from 'node:path'

import tsParser from '@typescript-eslint/parser'
import ts from 'typescript'

export function createTypedLintParser(rootNames, options, rootDir) {
  const snapshots = new Map()
  let projectVersion = 0
  const getFileKey = (fileName) => {
    const path = resolve(rootDir, fileName)
    return ts.sys.useCaseSensitiveFileNames ? path : path.toLowerCase()
  }
  const getScript = (fileName) => {
    const path = getFileKey(fileName)
    if (!snapshots.has(path)) {
      const text = ts.sys.readFile(fileName)
      if (text === undefined) return undefined
      snapshots.set(path, { snapshot: ts.ScriptSnapshot.fromString(text), version: 0 })
    }
    return snapshots.get(path)
  }
  const service = ts.createLanguageService(
    {
      ...ts.sys,
      useCaseSensitiveFileNames: () => ts.sys.useCaseSensitiveFileNames,
      getCurrentDirectory: () => rootDir,
      getCompilationSettings: () => options,
      getScriptFileNames: () => rootNames,
      getScriptSnapshot: (fileName) => getScript(fileName)?.snapshot,
      getScriptVersion: (fileName) => String(getScript(fileName)?.version ?? 0),
      getProjectVersion: () => String(projectVersion),
      getDefaultLibFileName: ts.getDefaultLibFilePath,
    },
    ts.createDocumentRegistry(ts.sys.useCaseSensitiveFileNames, rootDir)
  )
  return {
    parser: {
      ...tsParser,
      parseForESLint(code, parserOptions) {
        const previous = getScript(parserOptions.filePath)
        const snapshot = previous?.snapshot
        if (!snapshot || snapshot.getText(0, snapshot.getLength()) !== code) {
          snapshots.set(getFileKey(parserOptions.filePath), {
            snapshot: ts.ScriptSnapshot.fromString(code),
            version: (previous?.version ?? 0) + 1,
          })
          projectVersion++
        }
        // ESLint 的修复尚未写盘；类型程序必须读取当轮 code，而非旧磁盘或旧 SourceFile。
        return tsParser.parseForESLint(code, {
          ...parserOptions,
          project: false,
          projectService: false,
          programs: [service.getProgram()],
        })
      },
    },
    dispose() {
      service.dispose()
      snapshots.clear()
    },
  }
}
