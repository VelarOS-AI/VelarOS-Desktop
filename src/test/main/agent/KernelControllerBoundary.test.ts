/**
 * @test-meta
 * title: Kernel Controller 边界锁
 * summary: 主进程 · 智能体：约束 kernel controller contract 不暴露产品 UI 名词。
 * area: main
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const RootDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')
const KernelControllerPath = resolve(
  RootDir,
  'packages/agent-runtime/src/kernel/controller.ts'
)
const KernelSessionBridgePath = resolve(RootDir, 'src/main/chat/KernelSessionBridge.ts')

test('KernelSessionController keeps approval payload UI-neutral and bridge owns compatibility mapping', () => {
  const controllerSource = readFileSync(KernelControllerPath, 'utf-8')
  const bridgeSource = readFileSync(KernelSessionBridgePath, 'utf-8')

  assert.match(controllerSource, /approvalPayload\?:/)
  assert.equal(
    controllerSource.includes('userActionCardResults'),
    false,
    'kernel controller contract must not expose renderer user-action-card terminology'
  )
  assert.match(
    bridgeSource,
    /approvalPayload:\s*payload\.userActionCardResults/,
    'bridge should translate the legacy renderer request into a neutral kernel payload'
  )
  assert.match(
    bridgeSource,
    /userActionCardResults:\s*input\.approvalPayload/,
    'bridge should translate the neutral kernel payload back to the existing execution contract'
  )
})
