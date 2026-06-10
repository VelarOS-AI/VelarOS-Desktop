/**
 * @test-meta
 * title: TypeScript 补全映射
 * summary: 主进程 · 功能：验证 TypeScript LanguageService 补全项映射与项目配置解析。
 * area: main
 */
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'bun:test'
import * as ts from 'typescript'

import '@shared/extensions'

import { buildTypeScriptCompletionItems, mapTypeScriptCompletionKind } from '../../../main/workspace/workbench/TypeScriptCompletions'
import {
  acquireTypeScriptLanguageService,
  clearTypeScriptProjectCache,
} from '../../../main/workspace/workbench/TypeScriptProjectHost'

test('mapTypeScriptCompletionKind maps common script element kinds', () => {
  assert.equal(mapTypeScriptCompletionKind(ts.ScriptElementKind.functionElement), 'function')
  assert.equal(mapTypeScriptCompletionKind(ts.ScriptElementKind.interfaceElement), 'interface')
  assert.equal(mapTypeScriptCompletionKind(ts.ScriptElementKind.keyword), 'keyword')
})

test('TypeScript project host reads tsconfig compiler options and file names', () => {
  const projectRoot = mkdtempSync(join(tmpdir(), 'velaros-ts-host-'))
  const srcDir = join(projectRoot, 'src')
  mkdirSync(srcDir, { recursive: true })
  writeFileSync(
    join(projectRoot, 'tsconfig.json'),
    JSON.stringify(
      {
        compilerOptions: {
          strict: true,
          target: 'ES2020',
          module: 'ESNext',
          jsx: 'react-jsx',
        },
        include: ['src/**/*.ts'],
      },
      null,
      2
    )
  )
  const source = `export const appTitle = 'VelarOS'\nexport function greet(name: string) {\n  return name\n}\n\napp`
  writeFileSync(join(srcDir, 'app.ts'), source)

  clearTypeScriptProjectCache()
  const requestPath = join(srcDir, 'app.ts')
  const overlay = new Map([[requestPath, source]])
  const { service, files, compilerOptions } = acquireTypeScriptLanguageService(
    projectRoot,
    requestPath,
    [requestPath],
    overlay
  )

  assert.equal(compilerOptions.strict, true)
  assert.equal(compilerOptions.target, ts.ScriptTarget.ES2020)
  assert.ok(files.has(requestPath))

  const offset = source.length
  const items = buildTypeScriptCompletionItems({
    service,
    fileName: requestPath,
    offset,
    files,
    toRelativePath: (absolutePath) => absolutePath.slice(projectRoot.length + 1),
  })

  assert.ok(items.some((item) => item.label === 'appTitle'))
})

function readFile(path: string): string {
  return readFileSync(path, 'utf8')
}
