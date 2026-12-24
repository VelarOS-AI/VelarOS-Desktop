import { describe, expect, test } from 'bun:test'

import {
  buildStaticPageDefinitions,
  createPageRegistry,
  PageDefinitions,
} from '../../../../src/renderer/src/pages/registry/pageRegistry'

import { installedFeature } from '../fixtures/desktopFeature'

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

for (const [featureId, pageId] of [
  ['people', 'teams'],
  ['scheduled-tasks', 'tasks'],
] as const) {
  test(`停用 ${featureId} 时同时移除页面和侧栏入口`, () => {
    const disabled = createPageRegistry([installedFeature(featureId, { enabled: false })], false)
    expect(disabled.pathFor(pageId)).toBeUndefined()
    expect(disabled.NavigationPages.some((page) => page.id === pageId)).toBe(false)
    expect(disabled.PageDefinitions.some((page) => page.path === `/${pageId}`)).toBe(false)
    const active = createPageRegistry([installedFeature(featureId)], false)
    expect(active.pathFor(pageId)).toBe(`/${pageId}`)
    expect(active.NavigationPages.some((page) => page.id === pageId)).toBe(true)
  })
}

test('内置路由、侧栏与设置项按同一次目录投影，外部深链绑定安装代次', () => {
  const provider = installedFeature('@test/report', {
    delivery: 'external',
    contributes: {
      pages: [
        {
          id: 'report',
          label: 'Report',
          slot: 'sidebar',
          view: 'ui/index.html',
          when: 'project.bound',
        },
        {
          id: 'options',
          label: 'Options',
          slot: 'settings',
          view: 'ui/options.html',
          when: 'dependency.people.enabled',
        },
      ],
    },
  })
  const sidebar = `/features/%40test%2Freport/report/${provider.generation}` as const
  const settings = `/settings/features/%40test%2Freport/options/${provider.generation}` as const
  const cold = createPageRegistry([provider], false)
  expect(cold.pathFor('teams')).toBeUndefined()
  expect(cold.PageDefinitions.some((page) => page.path === '/teams')).toBe(false)
  expect(cold.NavigationPages.map((page) => page.id)).toEqual(['chat', 'settings'])
  expect(cold.findFeaturePage(sidebar)).toBeUndefined()
  expect(cold.settingsPages).toEqual([])

  const active = createPageRegistry([installedFeature('people'), provider], true)
  expect(active.pathFor('teams')).toBe('/teams')
  expect(active.PageDefinitions.some((page) => page.path === '/teams')).toBe(true)
  expect(active.NavigationPages.map((page) => page.id)).toEqual([
    'chat',
    'teams',
    'settings',
    sidebar,
  ])
  expect(active.pathFor(sidebar)).toBe(sidebar)
  expect(active.findFeaturePage(sidebar)?.src).toBe(
    `velaros-feature://${provider.generation}/ui/index.html`
  )
  expect(active.settingsPages.map((page) => page.path)).toEqual([settings])
  expect(active.findFeaturePage(settings)).toBe(active.settingsPages[0]!)
  const replaced = createPageRegistry(
    [{ ...provider, generation: '00000000-0000-4000-8000-000000000002' }],
    true
  )
  expect(replaced.pathFor(sidebar)).toBeUndefined()
  expect(replaced.findFeaturePage(settings)).toBeUndefined()
})
