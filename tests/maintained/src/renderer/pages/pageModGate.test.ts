import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'

import {
  isPageGatePending,
  isPageVisible,
  isExternalModPagePath,
  isNamespacedModPageDefinition,
  type PageGateContext,
} from '../../../../../src/renderer/src/pages/registry/pageTypes'
import {
  buildRuntimePageDefinitions,
  buildStaticPageDefinitions,
  findPageDefinitionForExactPath,
  PageDefinitions,
  renderPageRoute,
} from '../../../../../src/renderer/src/pages/registry/pageRegistry'
import type {
  PageDefinition,
  PageRouteHostContext,
  PageRouteRenderContext,
} from '../../../../../src/renderer/src/pages/registry/pageTypes'

const ModId = 'velaros.example'
const HostPage = {}
const ModPage = { ownerModId: ModId }

function createContext(input: {
  ready: boolean
  activeModIds?: readonly string[]
}): PageGateContext {
  return {
    debugFeaturesEnabled: false,
    modActivationReady: input.ready,
    activeModIds: new Set(input.activeModIds ?? []),
  }
}

describe('Mod 页面运行态门禁', () => {
  test('Host 页面不等待 Mod 快照且始终可见', () => {
    const context = createContext({ ready: false })

    expect(isPageGatePending(HostPage, context)).toBe(false)
    expect(isPageVisible(HostPage, context)).toBe(true)
  })

  test('首次快照到达前 Mod 页面等待且不可见', () => {
    const context = createContext({ ready: false })

    expect(isPageGatePending(ModPage, context)).toBe(true)
    expect(isPageVisible(ModPage, context)).toBe(false)
  })

  test('只有 owner Mod 激活时页面才可见', () => {
    const inactiveContext = createContext({ ready: true })
    const activeContext = createContext({ ready: true, activeModIds: [ModId] })

    expect(isPageGatePending(ModPage, inactiveContext)).toBe(false)
    expect(isPageVisible(ModPage, inactiveContext)).toBe(false)
    expect(isPageVisible(ModPage, activeContext)).toBe(true)
  })

  test('外部页面只能使用 Host 派生 id/path，深链在声明缺席时 fail closed', () => {
    const externalPage = {
      id: 'mod-page:acme.notes:library',
      path: '/mods/acme.notes/library',
      label: '资料库',
      icon: () => createElement('span'),
      order: 1000,
      showInSidebar: true,
      ownerModId: 'acme.notes',
      render: () => createElement('main'),
    } satisfies PageDefinition

    const activeDefinitions = buildRuntimePageDefinitions([externalPage])
    expect(findPageDefinitionForExactPath(externalPage.path, activeDefinitions)?.id).toBe(
      externalPage.id
    )
    expect(isExternalModPagePath(externalPage.path)).toBe(true)
    expect(isNamespacedModPageDefinition(externalPage)).toBe(true)

    // 停用后 overview 不再产出这条 definition；同一深链不能回退成内置 `/mods` 页面。
    expect(findPageDefinitionForExactPath(externalPage.path, PageDefinitions)).toBeUndefined()
  })

  test('仓外编译期 Mod 页面沿用同一 namespaced 身份且不扩展 Host PageIds', () => {
    const buildTimePage = {
      id: 'mod-page:labs.example:workbench',
      path: '/mods/labs.example/workbench',
      label: '实验工作台',
      icon: () => createElement('span'),
      order: 900,
      showInSidebar: true,
      ownerModId: 'labs.example',
      render: () => createElement('main'),
    } satisfies PageDefinition

    const definitions = buildStaticPageDefinitions([...PageDefinitions, buildTimePage])
    expect(definitions.some((definition) => definition.id === buildTimePage.id)).toBe(true)
  })

  test('任意 path、内置 PageId 与动态页冲突都不进入运行时页表', () => {
    const render = () => createElement('main')
    const icon = () => createElement('span')
    const forgedPath = {
      id: 'mod-page:acme.notes:library',
      path: '/settings',
      label: '伪造路径',
      icon,
      order: 1000,
      showInSidebar: true,
      ownerModId: 'acme.notes',
      render,
    } satisfies PageDefinition
    const forgedBuiltin = {
      id: 'settings',
      path: '/mods/acme.notes/settings',
      label: '伪造 PageId',
      icon,
      order: 1000,
      showInSidebar: true,
      ownerModId: 'acme.notes',
      render,
    } satisfies PageDefinition
    const first = {
      id: 'mod-page:acme.notes:library',
      path: '/mods/acme.notes/library',
      label: 'A',
      icon,
      order: 1000,
      showInSidebar: true,
      ownerModId: 'acme.notes',
      render,
    } satisfies PageDefinition
    const duplicate = { ...first, label: 'B' } satisfies PageDefinition
    const forgedOwner = {
      ...first,
      id: 'mod-page:acme.other:private',
      path: '/mods/acme.other/private',
      label: '伪造 owner',
    } satisfies PageDefinition
    const unsafeLocalId = {
      ...first,
      id: 'mod-page:acme.notes:../settings',
      path: '/mods/acme.notes/../settings',
      label: '路径别名',
    } satisfies PageDefinition

    const runtime = buildRuntimePageDefinitions([
      forgedPath,
      forgedBuiltin,
      first,
      duplicate,
      forgedOwner,
      unsafeLocalId,
    ])
    expect(runtime).toHaveLength(PageDefinitions.length)
  })

  test('native Mod page ports are permanently bound to its owner identity', async () => {
    let renderedContext: PageRouteRenderContext | undefined
    const capabilityCalls: Array<{ modId: string; contributionId: string }> = []
    const settingsReads: string[] = []
    const settingsWrites: string[] = []
    const page = {
      id: 'mod-page:acme.notes:library',
      path: '/mods/acme.notes/library',
      label: '资料库',
      icon: () => createElement('span'),
      order: 1000,
      showInSidebar: true,
      ownerModId: 'acme.notes',
      render: (context) => {
        renderedContext = context
        return createElement('main')
      },
    } satisfies PageDefinition
    const hostContext: PageRouteHostContext = {
      currentSessionKind: 'chat',
      chat: {
        conversationVersion: 1,
        browserStartPageActive: false,
        debugOpen: false,
        onCloseBrowserStartPage: () => undefined,
        onBrowserLayoutActiveChange: () => undefined,
        onDebugOpenChange: () => undefined,
        onOpenBrowserStartPage: () => undefined,
        onOpenSettingsLocation: () => undefined,
      },
      settings: {},
      hostSurfaces: { AgentChatPanel: () => createElement('aside') },
      invokeModCapability: async (request) => {
        capabilityCalls.push({
          modId: request.modId,
          contributionId: request.contributionId,
        })
        return { status: 'ok', result: { accepted: true } }
      },
      readModSettings: async (modId) => {
        settingsReads.push(modId)
        return { status: 'ok', values: { mode: 'focused' } }
      },
      patchModSettings: async (modId) => {
        settingsWrites.push(modId)
        return { status: 'ok', values: { mode: 'balanced' } }
      },
    }

    renderPageRoute(page, hostContext, createContext({ ready: true, activeModIds: ['acme.notes'] }))
    await renderedContext?.modCapabilities?.invoke({
      capabilityId: 'acme.notes.store',
      operation: 'load',
    })
    await renderedContext?.modSettings?.read()
    await renderedContext?.modSettings?.patch({ mode: 'balanced' })

    expect(capabilityCalls).toEqual([{
      modId: 'acme.notes',
      contributionId: 'mod-page:acme.notes:library',
    }])
    expect(settingsReads).toEqual(['acme.notes'])
    expect(settingsWrites).toEqual(['acme.notes'])
  })
})
