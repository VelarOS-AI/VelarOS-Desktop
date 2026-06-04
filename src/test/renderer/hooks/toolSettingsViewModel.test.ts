/**
 * @test-meta
 * title: 设置视图模型
 * summary: 渲染层 · 钩子钩子：设置视图模型的状态流转、副作用与生命周期。
 * area: renderer
 */
import '@velaros/core/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { buildToolCatalogCategories } from '../../../renderer/src/hooks/settings/toolSettingsViewModel'
import type { ToolOverview } from '../../../shared/types'

const makeTool = (name: string, description = `${name} description`) => ({
  name,
  description,
  permissions: [],
  capabilities: { effectKind: 'read' as const },
  categoryId: 'workspace-inspect' as const,
  systemEnabled: true,
  registrationStatus: 'active' as const,
})

const makeCategory = (
  id: 'workspace-inspect' | 'workspace-edit' | 'workspace-execute',
  tools: Array<ReturnType<typeof makeTool>>
) => ({
  category: {
    id,
    label: id,
    description: `${id} description`,
    toolOs: {
      domain: 'workspace' as const,
      defaultState: id === 'workspace-inspect' ? ('loadable' as const) : ('needs_setup' as const),
    },
    defaultEnabled: false,
    requiresExplicitEnable: true,
  },
  enabled: false,
  tools: tools.map((tool) => ({ ...tool, categoryId: id })),
})

test('buildToolCatalogCategories folds workspace tool categories into one workspace group', () => {
  const overview: ToolOverview = {
    enabledCategories: [],
    disabledToolNames: [],
    providers: [],
    totalTools: 3,
    categories: [
      makeCategory('workspace-inspect', [makeTool('velaros_workspace_read')]),
      makeCategory('workspace-edit', [makeTool('velaros_workspace_apply_edit')]),
      makeCategory('workspace-execute', [makeTool('velaros_workspace_run_command')]),
    ],
  }

  const categories = buildToolCatalogCategories({
    overview,
    locale: 'zh-CN',
    t: ((key: string, params?: Record<string, unknown>) => {
      if (key === 'tools.categoryEnabledCount') {
        return `已启用 ${params?.enabled}/${params?.total}`
      }
      return key
    }) as any,
    isToolEnabled: (name) => name === 'velaros_workspace_read',
    setToolEnabled: () => undefined,
  })

  assert.deepEqual(
    categories.map((category) => category.id),
    ['workspace']
  )
  assert.equal(categories[0]?.meta, '已启用 1/3')
  assert.deepEqual(
    categories[0]?.groups?.map((group) => [group.id, group.tools.map((tool) => tool.id)]),
    [
      ['workspace-inspect', ['velaros_workspace_read']],
      ['workspace-edit', ['velaros_workspace_apply_edit']],
      ['workspace-execute', ['velaros_workspace_run_command']],
    ]
  )
})
