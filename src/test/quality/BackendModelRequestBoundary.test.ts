/**
 * @test-meta
 * title: 后端模型请求边界
 * summary: 质量元测试：后端模型请求必须通过统一请求层发起和收集。
 * area: quality
 */
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const RootDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const BackendSourceDirs = [
  resolve(RootDir, 'src/main'),
  resolve(RootDir, 'packages/agent-runtime/src'),
  resolve(RootDir, 'packages/model-runtime/src'),
]
const BackendBusinessSourceDirs = [
  resolve(RootDir, 'src/main'),
  resolve(RootDir, 'packages/agent-runtime/src'),
]
const AllowedAiRequestImportFiles = new Set([
  'packages/model-runtime/src/AiSdkModelRequestTransport.ts',
])
const AiRequestImports = ['generateText', 'streamText', 'Output']
const LowerModelRequestLayerImports = ['AiSdkModelRequestTransport']
const GenericModelRequestServiceCalls =
  /\bmodelRequestService\.(?:requestObject|requestText|requestStreamText|openStream)\s*\(/u

function listTypeScriptFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = resolve(dir, entry)
    const stat = statSync(path)
    if (stat.isDirectory()) return listTypeScriptFiles(path)
    return path.endsWith('.ts') ? [path] : []
  })
}

function readAiRequestImports(source: string): string[] {
  return [...source.matchAll(/import\s*\{([\s\S]*?)\}\s*from\s*['"]ai['"]/gu)]
    .flatMap((match) => match[1]?.split(',') ?? [])
    .map((specifier) => specifier.replace(/\btype\b/gu, '').trim().split(/\s+as\s+/iu)[0] ?? '')
    .filter((specifier) => AiRequestImports.includes(specifier))
}

function readModelRuntimeImports(source: string): string[] {
  return [
    ...source.matchAll(/import\s*\{([\s\S]*?)\}\s*from\s*['"]@velaros\/model-runtime['"]/gu),
  ]
    .flatMap((match) => match[1]?.split(',') ?? [])
    .map((specifier) => specifier.replace(/\btype\b/gu, '').trim().split(/\s+as\s+/iu)[0] ?? '')
    .filter((specifier) => LowerModelRequestLayerImports.includes(specifier))
}

test('backend model requests are routed through the centralized request service', () => {
  const violations = BackendSourceDirs.flatMap((dir) => listTypeScriptFiles(dir)).flatMap((file) => {
    const relativePath = relative(RootDir, file).replaceAll('\\', '/')
    if (AllowedAiRequestImportFiles.has(relativePath)) return []

    const importedRequestSymbols = readAiRequestImports(readFileSync(file, 'utf8'))
    if (importedRequestSymbols.length === 0) return []

    return [`${relativePath}: ${importedRequestSymbols.join(', ')}`]
  })

  assert.deepEqual(violations, [])
})

test('backend business code uses the model request service instead of the AI SDK transport', () => {
  const violations = BackendBusinessSourceDirs.flatMap((dir) => listTypeScriptFiles(dir)).flatMap(
    (file) => {
      const relativePath = relative(RootDir, file).replaceAll('\\', '/')
      const lowerLayerImports = readModelRuntimeImports(readFileSync(file, 'utf8'))
      if (lowerLayerImports.length === 0) return []

      return [`${relativePath}: ${lowerLayerImports.join(', ')}`]
    }
  )

  assert.deepEqual(violations, [])
})

test('backend business code calls named auxiliary request interfaces instead of generic model helpers', () => {
  const violations = BackendBusinessSourceDirs.flatMap((dir) => listTypeScriptFiles(dir)).flatMap(
    (file) => {
      const source = readFileSync(file, 'utf8')
      if (!GenericModelRequestServiceCalls.test(source)) return []

      return [relative(RootDir, file).replaceAll('\\', '/')]
    }
  )

  assert.deepEqual(violations, [])
})
