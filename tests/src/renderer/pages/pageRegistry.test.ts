import { describe, expect, test } from 'bun:test'

import {
  buildStaticPageDefinitions,
  PageDefinitions,
} from '../../../../src/renderer/src/pages/registry/pageRegistry'

describe('静态页表校验', () => {
  test('页面身份不能重复', () => {
    expect(() => buildStaticPageDefinitions([...PageDefinitions, PageDefinitions[0]!])).toThrow(
      '页面 id 重复'
    )
  })
  test('路径重复的页面不能注册', () => {
    const chat = PageDefinitions.find((page) => page.id === 'chat')!
    const definitions = PageDefinitions.map((page) =>
      page.id === 'archive' ? { ...page, path: chat.path } : page
    )
    expect(() => buildStaticPageDefinitions(definitions)).toThrow('页面路径重复')
  })

  test('缺少页面时整份页表无效', () => {
    const withoutSettings = PageDefinitions.filter((definition) => definition.id !== 'settings')

    expect(() => buildStaticPageDefinitions(withoutSettings)).toThrow()
  })
})
