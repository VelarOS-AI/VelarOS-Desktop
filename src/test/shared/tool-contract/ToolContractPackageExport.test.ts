/**
 * @test-meta
 * title: 工具契约包导出
 * summary: 共享 · 工具契约工具契约：工具契约包导出的定义、导出与模式捆绑。
 * area: shared
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { test } from 'bun:test'

import {
  createToolSchemaBundle,
  defineToolContract,
  isTrue,
} from '@velaros/core'

test('@velaros/core publishes the tool-contract subpath', () => {
  const packageJson = JSON.parse(readFileSync('packages/core/package.json', 'utf8')) as {
    exports: Record<string, unknown>
  }

  assert.deepEqual(packageJson.exports['./tool-contract'], {
    types: './dist/tool-contract/index.d.ts',
    import: './dist/tool-contract/index.js',
  })
})

test('@velaros/core source root re-exports tool-contract primitives', () => {
  assert.equal(typeof defineToolContract, 'function')
  assert.equal(typeof createToolSchemaBundle, 'function')
})

test('@velaros/core source root re-exports type guard primitives', () => {
  const packageJson = JSON.parse(readFileSync('packages/core/package.json', 'utf8')) as {
    exports: Record<string, unknown>
  }

  assert.equal(packageJson.exports['./typeGuards'], undefined)
  assert.equal(isTrue(true), true)
  assert.equal(isTrue(false), false)
})

test('@velaros/core root keeps host-only CLI on the explicit subpath', () => {
  const packageJson = JSON.parse(readFileSync('packages/core/package.json', 'utf8')) as {
    exports: Record<string, unknown>
  }
  const sourceRoot = readFileSync('packages/core/src/index.ts', 'utf8')

  assert.deepEqual(packageJson.exports['./cli'], {
    types: './dist/cli/index.d.ts',
    import: './dist/cli/index.js',
  })
  assert.doesNotMatch(sourceRoot, /export\s+\*\s+from\s+['"]\.\/cli['"]/u)
})
