import { describe, expect, test } from 'bun:test'

import {
  buildWorkbenchGitChangeItems,
  buildWorkbenchGitCommitDraft,
  buildWorkbenchGitDecorationMap,
} from '../../../../../../packages/workbench/src/models/git/workbenchGitModel'

describe('Workbench Git product model', () => {
  test('在独立产品包中归一化变更并构建目录装饰', () => {
    const items = buildWorkbenchGitChangeItems([
      {
        path: 'src/features/workbench.ts',
        indexStatus: ' ',
        workTreeStatus: 'M',
      },
      {
        path: 'README.md',
        indexStatus: '?',
        workTreeStatus: '?',
      },
    ])

    expect(items.map((item) => item.group)).toEqual(['unstaged', 'untracked'])
    expect(buildWorkbenchGitDecorationMap(items).get('src')).toMatchObject({
      isDirectory: true,
      tone: 'modified',
    })
  })

  test('提交文案属于 Workbench 领域逻辑而不是 Desktop 组件', () => {
    const [item] = buildWorkbenchGitChangeItems([
      {
        path: 'README.md',
        indexStatus: '?',
        workTreeStatus: '?',
      },
    ])

    expect(buildWorkbenchGitCommitDraft([item], 'zh-CN')).toBe('添加 README.md')
    expect(buildWorkbenchGitCommitDraft([item], 'en-US')).toBe('Add README.md')
  })
})
