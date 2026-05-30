import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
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
