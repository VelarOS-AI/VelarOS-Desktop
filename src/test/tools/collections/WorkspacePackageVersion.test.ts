/**
 * @test-meta
 * title: 工作区包版本
 * summary: 工具 · 集合工具集合：工作区包版本的模式定义、执行与返回格式。
 * area: tools
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

import { WORKSPACE_PACKAGE_VERSION } from '@velaros/workspace'

const RootDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')
const WorkspacePackageJsonPath = resolve(RootDir, 'packages/workspace/package.json')

test('workspace runtime package version matches package manifest', () => {
  const manifest = JSON.parse(readFileSync(WorkspacePackageJsonPath, 'utf8')) as {
    version?: string
  }

  assert.equal(WORKSPACE_PACKAGE_VERSION, manifest.version)
})
