/**
 * @test-meta
 * title: 浏览器工作区页面按 workspace context 隔离
 * summary: 渲染层/主进程边界：浏览器页面 runtime key 使用 workspace context scope，避免切换工作区时复用旧页面。
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const TestDir = dirname(fileURLToPath(import.meta.url))
const RepoRoot = resolve(TestDir, '../../../..')

function readRepoFile(path: string): string {
  return readFileSync(resolve(RepoRoot, path), 'utf8')
}

test('renderer browser IPC carries workspace-context browser scope id', () => {
  const rendererIpcContract = readRepoFile('packages/ipc/src/rendererIpcContract.ts')
  const rendererIpc = readRepoFile('src/renderer/src/ipc/index.ts')
  const attachment = readRepoFile(
    'src/renderer/src/hooks/chat/browser/useBrowserPageStageAttachment.ts'
  )
  const actions = readRepoFile('src/renderer/src/hooks/chat/browser/useBrowserPageStageActions.ts')
  const stage = readRepoFile('src/renderer/src/hooks/chat/browser/useBrowserPageStage.ts')

  assert.match(rendererIpcContract, /browserScopeId:\s*LooseOptional<string>/u)
  assert.match(rendererIpc, /System_AttachBrowserPage[\s\S]*browserScopeId,/u)
  assert.match(rendererIpc, /System_DetachBrowserPage[\s\S]*browserScopeId,/u)
  assert.match(rendererIpc, /System_NavigateBrowserPage[\s\S]*browserScopeId,/u)
  assert.match(rendererIpc, /System_CaptureBrowserPageScreenshot[\s\S]*browserScopeId,/u)
  assert.match(
    attachment,
    /rendererIpc\.browser\.attachBrowserPage\(\s*targetSessionId,\s*targetScopeId,/u
  )
  assert.match(
    attachment,
    /rendererIpc\.browser\.launchExternalBrowserPage\(\s*targetSessionId,\s*targetScopeId,/u
  )
  assert.match(stage, /rendererIpc\.browser\.detachBrowserPage\(sessionId,\s*scopeId\)/u)
  assert.match(
    actions,
    /rendererIpc\.browser\.navigateBrowserPage\(\s*targetSessionId,\s*targetScopeId,/u
  )
  assert.match(
    actions,
    /rendererIpc\.browser\.captureBrowserPageScreenshot\(\s*targetSessionId,\s*targetScopeId,/u
  )
})

test('main browser presentation uses browserScopeId as runtime key only', () => {
  const coreTypes = readRepoFile('packages/core/src/types/system.ts')
  const service = readRepoFile('src/main/system/service/SystemBrowserService.ts')
  const systemService = readRepoFile('src/main/system/service/SystemService.ts')
  const ipc = readRepoFile('src/main/system/Ipc.ts')

  assert.match(coreTypes, /browserScopeId\?:\s*LooseOptional<string>/u)
  assert.match(service, /function resolveBrowserRuntimeSessionId/u)
  assert.match(
    service,
    /const runtimeSessionId = resolveBrowserRuntimeSessionId\(request\)[\s\S]*this\.getBrowserContext\(request\.sessionId\)[\s\S]*this\.browserRuntime\.presentPage\(\s*runtimeSessionId,/u
  )
  assert.match(
    service,
    /this\.browserRuntime\.navigatePage\(runtimeSessionId,\s*browserContext,/u
  )
  assert.match(
    service,
    /this\.browserRuntime\.captureScreenshot\(runtimeSessionId,\s*browserContext,/u
  )
  assert.match(service, /this\.browserRuntime\.hideSession\(runtimeSessionId\)/u)
  assert.match(systemService, /detachBrowserPage\(\s*request: SystemBrowserPageRuntimeRequest/u)
  assert.match(ipc, /this\.systemService\.detachBrowserPage\(withResolvedSystemSession\(event, request\)\)/u)
})
