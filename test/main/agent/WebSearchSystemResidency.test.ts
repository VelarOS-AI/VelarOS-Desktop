import { expect, test } from 'bun:test'

import { applyRunProfileToolExposure } from '@velaros/agent-runtime'
import { getDefaultToolCategoriesForSpace } from '@velaros/core/constants/toolSpacePolicy'
import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'
import type { ToolDescriptor } from '@velaros/core/types'

const webToolDescriptors = [
  { name: 'web_search', categoryId: 'web' },
  { name: 'web_read', categoryId: 'web' },
] as const satisfies readonly Pick<ToolDescriptor, 'name' | 'categoryId'>[]

test('system workspace keeps web search category in its default resident tool space', () => {
  const systemCategories = getDefaultToolCategoriesForSpace(WorkspaceSpaceKind.System)
  const browserCategories = getDefaultToolCategoriesForSpace(WorkspaceSpaceKind.Browser)

  expect(systemCategories).toContain('web')
  expect(browserCategories).not.toContain('web')
})

test('web search tools stay resident when run profile budgets are tight', () => {
  const exposure = applyRunProfileToolExposure(
    ['web_search', 'web_read', 'large_situational_tool'],
    'compact',
    {
      toolDescriptors: [
        ...webToolDescriptors,
        { name: 'large_situational_tool', categoryId: 'general' },
      ] as ToolDescriptor[],
      toolSchemaChars: {
        web_search: 10,
        web_read: 10,
        large_situational_tool: 100,
      },
      maxToolSchemaCharsOverride: 20,
    }
  )

  expect(exposure.allowedTools).toEqual(['web_search', 'web_read'])
  expect(exposure.droppedTools).toEqual(['large_situational_tool'])
})
