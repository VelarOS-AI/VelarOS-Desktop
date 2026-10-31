import { describe, expect, test } from 'bun:test'

import {
  buildStaticPageDefinitions,
  PageDefinitionById,
  PageDefinitions,
} from '../../../../src/renderer/src/pages/registry/pageRegistry'
import { isPageVisible } from '../../../../src/renderer/src/pages/registry/pageTypes'

describe('页面可见性', () => {
  test('调试能力开启时可见，不依赖开发环境', () => {
    expect(isPageVisible({ devGate: 'debugFeatures' }, { debugFeaturesEnabled: true })).toBe(true)
  })

  test('没有开发门的页面始终可见', () => {
    expect(isPageVisible({}, { debugFeaturesEnabled: false })).toBe(true)
  })

  test('开发门页面在关闭调试能力时不可见', () => {
    expect(isPageVisible({ devGate: 'debugFeatures' }, { debugFeaturesEnabled: false })).toBe(false)
  })
})

describe('静态页表校验', () => {
  test('路径重复的页面不能注册', () => {
    const duplicatePath = { ...PageDefinitionById.chat, id: 'archive' as const }

    expect(() => buildStaticPageDefinitions([...PageDefinitions, duplicatePath])).toThrow()
  })

  test('缺少页面时整份页表无效', () => {
    const withoutSettings = PageDefinitions.filter((definition) => definition.id !== 'settings')

    expect(() => buildStaticPageDefinitions(withoutSettings)).toThrow()
  })
})
