import { describe, expect, test } from 'bun:test'

import {
  isPageVisible,
  type PageGateContext,
} from '../../../../../src/renderer/src/pages/registry/pageTypes'
import {
  buildStaticPageDefinitions,
  PageDefinitionById,
  PageDefinitions,
} from '../../../../../src/renderer/src/pages/registry/pageRegistry'

const ModId = 'velaros.example'

function createContext(connectedModIds: readonly string[] = []): PageGateContext {
  const connected = new Set(connectedModIds)
  return { debugFeaturesEnabled: false, isModConnected: (modId) => connected.has(modId) }
}

describe('页面 owner 门禁', () => {
  test('Host 页面始终可见', () => {
    expect(isPageVisible({}, createContext())).toBe(true)
  })

  test('只有 owner 接回当前 Platform 后页面才可见', () => {
    const page = { ownerModId: ModId }

    expect(isPageVisible(page, createContext())).toBe(false)
    expect(isPageVisible(page, createContext([ModId]))).toBe(true)
  })
})

describe('静态页表校验', () => {
  test('路径重复的页面不能注册', () => {
    const duplicatePath = { ...PageDefinitionById.chat, id: 'scheduled-tasks' as const }

    expect(() => buildStaticPageDefinitions([...PageDefinitions, duplicatePath])).toThrow()
  })

  test('缺少 Host 必备页面时整份页表无效', () => {
    const withoutSettings = PageDefinitions.filter((definition) => definition.id !== 'settings')

    expect(() => buildStaticPageDefinitions(withoutSettings)).toThrow()
  })
})
