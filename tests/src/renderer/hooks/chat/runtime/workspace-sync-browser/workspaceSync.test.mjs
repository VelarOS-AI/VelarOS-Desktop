// 用途：People 欢迎与空团队不取得工作区，真实人员选择仍同步，后台文件通知保持订阅。
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { withRendererBrowser } from '../../../../fixtures/rendererBrowser.mjs'

const fixturePath = '/tests/src/renderer/hooks/chat/runtime/workspace-sync-browser/index.html'
const boundaryModules = {
  '@/ipc': `
    const request = (method, sessionId) => window.workspaceSyncProof.request(method, sessionId);
    export const rendererIpcAvailable = true;
    export const resolveDroppedFilePath = () => '';
    export const rendererIpc = {
      settings: { onFeaturesChanged: () => () => {}, listFeatures: async () => ({ok:true,data:[]}) },
      people: {
        listPeople: async () => window.workspaceSyncProof.members(),
        onPeopleChanged: listener => window.workspaceSyncProof.subscribePeople(listener),
      },
      system: { setSystemWorkspaceActive: async id => request('system', id) },
      desktop: { getDesktopSpaceOverview: async id => request('overview', id) },
      project: {
        setActiveProjectRoot: async id => request('project', id),
        onProjectFilesChanged: listener => window.workspaceSyncProof.subscribeFiles(listener),
      },
      browser: { enterBrowserSite: async id => request('browser', id) },
    };
  `,
  '@/i18n/core/I18nContext': 'export const useI18n = () => ({ locale: "en-US", t: key => key });',
  '@/hooks/app/provider/AppConfigProvider':
    'export const useAppConfig = () => ({ modelProvider: { isReady: false, providerRuntimeConfigs: [] } });',
  '@/hooks/chat/config/useChatConfig': 'export const useChatConfig = () => ({ config: null });',
  '@/hooks/chat/runtime/hooks/useChatStreaming': `
    const noop = () => {};
    export const useChatStreaming = () => ({
      prepareSessionStreamStart: noop, interruptActiveStream: noop, discardSessionStreamState: noop,
      flushSessionCache: noop, markSessionStreaming: noop, isSessionStreaming: () => false,
      flushAllPendingEvents: noop,
    });
  `,
  '@/hooks/chat/runtime/hooks/useChatExecutionActions':
    'export const useChatExecutionActions = () => ({});',
  '@/hooks/chat/runtime/hooks/useChatPersistence': 'export const useChatPersistence = () => {};',
  '@/hooks/chat/runtime/hooks/useChatSessionActions':
    'export const useChatSessionActions = () => ({});',
  '@/hooks/chat/runtime/hooks/useChatMessagePaging':
    'export const useChatMessagePaging = () => ({ isLoading: false });',
  './useChatDiskHydrate': `
    import { useChatStore } from '@/hooks/chat/runtime/models/chatStore';
    export const useChatDiskHydrateEffect = () => useChatStore(state => state.diskSessionHydrated);
  `,
  './useChatGatewayBridges': 'export const useChatGatewayBridges = () => {};',
  './useChatSupportedModelsGate': 'export const useChatSupportedModelsGateEffect = () => {};',
  './useChatThinkingTranslation': 'export const useChatThinkingTranslation = () => () => {};',
}

test('only selected Person work synchronizes its workspace, while file events remain global', {
  timeout: 60000,
}, async () => {
  await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
    await page.goto(url)
    await page.waitForFunction(() => !!window.workspaceSyncProof)
    const proof = (method, value) =>
      page.evaluate(({ method, value }) => window.workspaceSyncProof[method](value), {
        method,
        value,
      })
    const settle = () =>
      page.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      )
    const snapshot = () => proof('snapshot')

    await proof('mount')
    await settle()
    assert.deepEqual(await snapshot(), {
      requests: [],
      fileSubscriptions: 0,
      workspaceVersion: 0,
    })
    await proof('setHydrated', true)
    await settle()
    assert.deepEqual((await snapshot()).requests, [], 'People welcome owns no workspace')
    assert.equal((await snapshot()).fileSubscriptions, 1)
    await proof('select', null)
    await settle()
    assert.deepEqual((await snapshot()).requests, [], 'an empty team owns no workspace')

    await proof('changeFiles')
    await settle()
    assert.equal(
      (await snapshot()).workspaceVersion,
      1,
      'background Person work receives file events'
    )
    assert.deepEqual((await snapshot()).requests, [])
    await proof('select', 'person-work')
    await settle()
    const request = { method: 'system', sessionId: 'person-work' }
    assert.deepEqual((await snapshot()).requests, [request])
    await proof('select', null)
    await settle()
    assert.deepEqual((await snapshot()).requests, [request])
    await proof('select', 'team')
    await settle()
    assert.deepEqual((await snapshot()).requests, [request, request])
    await proof('unmount')
    assert.equal((await snapshot()).fileSubscriptions, 0)
    assert.deepEqual(errors, [])
  })
})

test('删除广播一次解绑当前及归档会话，启动时清理遗漏绑定，保留消息和流式状态', {
  timeout: 45000,
}, async () => {
  await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
    await page.goto(url)
    await page.waitForFunction(() => !!window.workspaceSyncProof)
    await page.evaluate(() => {
      window.workspaceSyncProof.mount()
      window.workspaceSyncProof.prepareBindings()
      window.workspaceSyncProof.setHydrated(true)
    })
    await page.waitForFunction(
      () => window.workspaceSyncProof.bindings().sessions[3].personId === null
    )
    const before = await page.evaluate(() => window.workspaceSyncProof.bindings())
    assert.equal(before.subscriptions, 1)
    assert.ok(before.sessions[0].personId)
    assert.equal(before.sessions[1].personId, before.sessions[0].personId)
    assert.ok(before.sessions[2].personId)
    const after = await page.evaluate(() => {
      window.workspaceSyncProof.removePerson()
      return window.workspaceSyncProof.bindings()
    })
    before.sessions[0].personId = null
    before.sessions[1].personId = null
    assert.deepEqual(after, before)
    await page.evaluate(() => window.workspaceSyncProof.unmount())
    assert.equal(await page.evaluate(() => window.workspaceSyncProof.bindings().subscriptions), 0)
    assert.deepEqual(errors, [])
  })
})
