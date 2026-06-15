/**
 * @test-meta
 * title: 工具注册表边界锁边界锁
 * summary: 主进程 · 工具边界锁：约束工具注册表边界锁的跨层依赖与违规用法。
 * area: main
 */
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const RootDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')
const ToolRegistryPath = resolve(RootDir, 'src/main/tools/ToolRegistry.ts')
const ToolSurfaceCatalogPath = resolve(RootDir, 'src/main/tools/ToolSurfaceCatalog.ts')
const ToolTypesPath = resolve(RootDir, 'src/main/tools/ToolTypes.ts')
const WorkspaceToolTypesPath = resolve(
  RootDir,
  'src/main/tools/collections/workspace/Types.ts'
)
const ToolRuntimeTypePaths = [
  ToolTypesPath,
  WorkspaceToolTypesPath,
  resolve(RootDir, 'packages/browser-tools/src/Types.ts'),
  resolve(RootDir, 'packages/office-tools/src/officeShared.ts'),
  resolve(RootDir, 'packages/system-tools/src/Types.ts'),
  resolve(RootDir, 'packages/memory/src/Types.ts'),
]
const ExternalToolDefinitionGlobs = [
  {
    dir: 'src/main/tools/collections',
    helper: 'defineVelaTool|defineWorkspaceVelaTool|defineDesktopWorkspaceTool',
  },
  {
    dir: 'packages/browser-tools/src',
    helper: 'defineBrowserTool',
  },
  {
    dir: 'packages/office-tools/src',
    helper: 'defineOfficeTool',
  },
  {
    dir: 'packages/system-tools/src',
    helper: 'defineSystemTool',
  },
  {
    dir: 'packages/memory/src',
    helper: 'defineMemoryTool',
  },
]
const ToolSourceDirs = ExternalToolDefinitionGlobs.map(({ dir }) => dir)

function listFilesRecursive(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = resolve(dir, entry)
    return statSync(path).isDirectory() ? listFilesRecursive(path) : [path]
  })
}

const ExtractedRegistryMembers = [
  'schemaSerializedCharsCache',
  'schemaJsonCache',
  'toAiInputSchema',
  'getOrComputeJsonSchema',
  'getOrComputeSerializedChars',
  'getOrComputeSerializedCharsForContext',
  'getOrComputeSerializedCharsForSurface',
  'resolveToolSurface',
  'resolveToolSurfaceForContext',
  'resolveToolSurfaceForProfile',
  'shouldDemoteLargeToolSurface',
  'resolveManifestFirstSurface',
]

test('memory package uses the short package name without legacy alias', () => {
  const rootPackageJson = readFileSync(resolve(RootDir, 'package.json'), 'utf-8')
  const rootTsconfig = readFileSync(resolve(RootDir, 'tsconfig.json'), 'utf-8')
  const nodeTsconfig = readFileSync(resolve(RootDir, 'tsconfig.node.json'), 'utf-8')
  const viteConfig = readFileSync(resolve(RootDir, 'electron.vite.config.ts'), 'utf-8')
  const memoryPackageJson = readFileSync(
    resolve(RootDir, 'packages/memory/package.json'),
    'utf-8'
  )

  for (const source of [
    rootPackageJson,
    rootTsconfig,
    nodeTsconfig,
    viteConfig,
    memoryPackageJson,
  ]) {
    assert.equal(source.includes('@velaros/memory-knowledge'), false)
    assert.equal(source.includes('packages/memory-knowledge'), false)
  }

  assert.match(rootPackageJson, /"@velaros\/memory": "workspace:\*"/)
  assert.match(rootTsconfig, /"@velaros\/memory": \["\.\/packages\/memory\/src\/index\.ts"\]/)
  assert.match(nodeTsconfig, /"@velaros\/memory":/)
  assert.match(viteConfig, /'@velaros\/memory'/)
  assert.match(memoryPackageJson, /"name": "@velaros\/memory"/)
})

test('memory package keeps tool implementations under src/tools', () => {
  const oldFiles = [
    'packages/memory/src/Memory.tool.ts',
    'packages/memory/src/MemoryTools.ts',
    'packages/memory/src/Knowledge.tool.ts',
    'packages/memory/src/KnowledgeTools.ts',
  ]

  for (const file of oldFiles) {
    assert.equal(existsSync(resolve(RootDir, file)), false, `${file} should move under src/tools`)
  }

  assert.equal(existsSync(resolve(RootDir, 'packages/memory/src/tools/memory/index.ts')), true)
  assert.equal(existsSync(resolve(RootDir, 'packages/memory/src/tools/memory/Memory.tool.ts')), true)
  assert.equal(existsSync(resolve(RootDir, 'packages/memory/src/tools/knowledge/index.ts')), true)
  assert.equal(
    existsSync(resolve(RootDir, 'packages/memory/src/tools/knowledge/Knowledge.tool.ts')),
    true
  )
})

test('memory package source uses short package-local API names', () => {
  const sourceFiles = listFilesRecursive(resolve(RootDir, 'packages/memory/src')).filter((file) =>
    file.endsWith('.ts')
  )

  for (const file of sourceFiles) {
    const source = readFileSync(file, 'utf-8')
    assert.equal(source.includes('MemoryKnowledge'), false, file)
    assert.equal(source.includes('memoryKnowledge'), false, file)
  }
})

test('ToolRegistry delegates surface selection and schema caching to ToolSurfaceCatalog', () => {
  const registrySource = readFileSync(ToolRegistryPath, 'utf-8')

  assert.equal(existsSync(ToolSurfaceCatalogPath), true, 'ToolSurfaceCatalog.ts should exist')
  const catalogSource = readFileSync(ToolSurfaceCatalogPath, 'utf-8')

  assert.match(catalogSource, /class ToolSurfaceCatalog/)
  for (const member of ExtractedRegistryMembers) {
    assert.equal(
      registrySource.includes(member),
      false,
      `${member} should live in ToolSurfaceCatalog`
    )
  }
})

test('ToolSurfaceCatalog uses the global tool-contract schema adapter', () => {
  const catalogSource = readFileSync(ToolSurfaceCatalogPath, 'utf-8')

  assert.match(catalogSource, /@velaros\/core\/tool-contract/)
  assert.match(catalogSource, /schemaToInputSchema/)
  assert.equal(catalogSource.includes('withReadBoundJsonSchemaConstraints'), false)
  assert.equal(catalogSource.includes('z.toJSONSchema'), false)
})

test('desktop tool surface types alias the global tool-contract surface', () => {
  const sources = [readFileSync(ToolTypesPath, 'utf-8'), readFileSync(WorkspaceToolTypesPath, 'utf-8')]

  for (const source of sources) {
    assert.match(source, /@velaros\/core\/tool-contract/)
    assert.match(source, /ToolContractSurface/)
    assert.equal(source.includes('interface VelaToolSurface'), false)
  }
})

test('tool implementation types alias the global runtime contract', () => {
  for (const path of ToolRuntimeTypePaths) {
    const source = readFileSync(path, 'utf-8')

    assert.match(source, /@velaros\/core\/tool-contract/, path)
    assert.match(source, /ToolContractRuntimeSpec/, path)
    assert.equal(source.includes('interface VelaTool<'), false, path)
    assert.equal(source.includes('interface VelaToolSurface'), false, path)
  }
})

test('external package tools use canonical runtime factories at definition sites', () => {
  const definitionFiles = new Set<string>()

  for (const { dir, helper } of ExternalToolDefinitionGlobs) {
    const absoluteDir = resolve(RootDir, dir)
    const files = listFilesRecursive(absoluteDir)

    for (const file of files) {
      if (!/\.tool\.ts$/i.test(file)) continue
      const source = readFileSync(file, 'utf-8')
      if (!new RegExp(helper).test(source) && !source.includes(': VelaTool<')) continue

      definitionFiles.add(file)
      assert.match(source, new RegExp(`\\b(?:${helper})\\b`), file)
      assert.equal(source.includes(': VelaTool<'), false, file)
      assert.equal(source.includes('import type { VelaTool }'), false, file)
      assert.equal(source.includes('toolDescription('), false, file)
      assert.equal(source.includes('structureToolDescriptionForModel as toolDescription'), false, file)
      assert.doesNotMatch(source, /examples:\s*\[\s*['"`]/, file)
    }
  }

  assert.equal(definitionFiles.size > 0, true)
})

test('tool source units do not use legacy description authoring', () => {
  const sourceFiles = ToolSourceDirs.flatMap((dir) =>
    listFilesRecursive(resolve(RootDir, dir)).filter((file) => /\.ts$/i.test(file))
  )

  for (const file of sourceFiles) {
    const source = readFileSync(file, 'utf-8')

    assert.equal(source.includes('structureToolDescriptionForModel as toolDescription'), false, file)
    assert.equal(source.includes('toolDescription('), false, file)
    assert.doesNotMatch(source, /examples:\s*\[\s*['"`]/, file)
  }

  assert.equal(sourceFiles.length > 0, true)
})
