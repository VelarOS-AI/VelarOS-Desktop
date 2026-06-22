/**
 * @test-meta
 * title: 工具设置资源门控
 * summary: 验证缺少资源插件时工具目录行会被前端禁用。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { ToolCategoryDefinitions } from '@velaros/core/constants/toolCategories'
import type { ToolOverview } from '@velaros/core/types'

import { buildToolCatalogCategories } from '../../../renderer/src/hooks/settings/toolSettingsViewModel'

test('buildToolCatalogCategories disables tools gated by missing resource plugins', () => {
  const overview: ToolOverview = {
    enabledCategories: ['office'],
    disabledToolNames: [],
    providers: [],
    totalTools: 1,
    categories: [
      {
        category: ToolCategoryDefinitions.office,
        enabled: true,
        tools: [
          {
            name: 'convert_document_to_markdown',
            description: 'Convert documents.',
            permissions: [],
            categoryId: 'office',
            systemEnabled: true,
            registrationStatus: 'active',
          },
        ],
      },
    ],
  }

  const categories = buildToolCatalogCategories({
    overview,
    locale: 'zh-CN',
    t: (key, params) =>
      key === 'tools.categoryEnabledCount'
        ? `${params?.enabled}/${params?.total}`
        : key,
    isToolEnabled: () => true,
    setToolEnabled: () => undefined,
    disabledToolMessageByName: new Map([
      ['convert_document_to_markdown', '缺少 MarkItDown 资源包'],
    ]),
  })

  const tool = categories[0]?.groups?.[0]?.tools[0] ?? categories[0]?.tools[0]

  assert.equal(tool?.disabled, true)
  assert.equal(tool?.enabled, false)
  assert.match(tool?.meta ?? '', /缺少 MarkItDown 资源包/u)
  assert.equal(categories[0]?.meta, '0/1')
})
