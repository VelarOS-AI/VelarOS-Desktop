/**
 * @test-meta
 * title: 模型 IPC 契约
 * summary: 主进程 · 模型：约束模型 IPC 不再保留旧字符串请求兼容形态。
 * area: main
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const RootDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')
const ModelIpcPath = resolve(RootDir, 'src/main/model/Ipc.ts')
const IpcContractsPath = resolve(RootDir, 'packages/ipc/src/contracts.ts')

test('Model_ListProviderModels only accepts request objects', () => {
  const modelIpcSource = readFileSync(ModelIpcPath, 'utf-8')
  const contractSource = readFileSync(IpcContractsPath, 'utf-8')

  assert.doesNotMatch(modelIpcSource, /ListProviderModelsRequest\s*\|\s*ChatProviderId/)
  assert.doesNotMatch(contractSource, /ListProviderModelsRequest\s*\|\s*ChatProviderId/)
  assert.doesNotMatch(modelIpcSource, /isString\(request\)/)
})
