import { describe, expect, test } from 'bun:test'

import { extractMessageFileChangeDescriptors } from '../../../../../../packages/core/src/utils/messageFileChanges'
import { createWorkbenchChatSurfaceScope } from '../../../../../../packages/workbench/src/composition/workbenchChatComposition'
import { isCodeGraphResourceAvailable } from '../../../../../../packages/workbench/src/models/codeGraph/workbenchCodeGraphLoading'
import {
  buildWorkbenchKeymapConflicts,
  DEFAULT_WORKBENCH_KEYBOARD_SHORTCUT_MAP,
} from '../../../../../../packages/workbench/src/models/layout/workbenchKeyboardShortcuts'
import {
  createWorkbenchProject,
  readWorkbenchProjects,
  saveWorkbenchProjects,
} from '../../../../../../packages/workbench/src/models/project/workbenchProjects'
import type { StorageLike } from '../../../../../../packages/workbench/src/persistence/localStorageJsonStore'
import { createDesktopWorkbenchLocalization } from '../../../../../../apps/desktop/src/renderer/src/runtime/workbench/createDesktopWorkbenchLocalization'
import { resolveWorkbenchBrowserActivationToken } from '../../../../../../apps/desktop/src/renderer/src/runtime/workbench/chat/desktopWorkbenchChatProjection'

function createMemoryStorage(): StorageLike {
  const values = new Map<string, string>()
  return {
    getItem: (key) => values.get(key) ?? null,
    removeItem: (key) => {
      values.delete(key)
    },
    setItem: (key, value) => {
      values.set(key, value)
    },
  }
}

describe('Workbench product boundary', () => {
  test('项目模型通过产品自有持久化适配层运行', () => {
    const storage = createMemoryStorage()
    const project = createWorkbenchProject('/workspace/velaros', 42)

    saveWorkbenchProjects([project], storage)

    expect(readWorkbenchProjects(storage)).toEqual([project])
  })

  test('Desktop 本地化实现通过组合适配器注入 Workbench', async () => {
    const localeChanges: string[] = []
    const localization = createDesktopWorkbenchLocalization({
      locale: 'zh-CN',
      setLocale: async (locale) => {
        localeChanges.push(locale)
      },
      t: (key, params) => `${key}:${params?.count ?? ''}`,
    })

    expect(localization.t('workbench.gitCommitFileCount', { count: 3 })).toBe(
      'workbench.gitCommitFileCount:3'
    )
    await localization.setLocale('en-US')
    expect(localeChanges).toEqual(['en-US'])
  })

  test('Kernel 文件变更解析器为 Workbench action 与 AI 归档提供同一份变更描述', () => {
    const descriptors = extractMessageFileChangeDescriptors({
      blocks: [
        {
          type: 'tool-call',
          toolCallId: 'tool-1',
          toolName: 'ws_edit',
          args: {},
          result: {
            newRevisions: {
              'src/existing.ts': 'revision-2',
              'src/new.ts': 'revision-1',
            },
            oldRevisions: {
              'src/existing.ts': 'revision-1',
            },
            transactions: [
              {
                transactionId: 'transaction-1',
                changedFiles: ['src/new.ts', 'src/existing.ts'],
              },
            ],
          },
        },
      ],
    } as Parameters<typeof extractMessageFileChangeDescriptors>[0])

    expect(descriptors).toEqual([
      {
        changeId: 'transaction-1',
        path: 'src/new.ts',
        created: true,
        toolCallId: 'tool-1',
      },
      {
        changeId: 'transaction-1',
        path: 'src/existing.ts',
        created: false,
        toolCallId: 'tool-1',
      },
    ])
  })

  test('内联 write 结果保留可直接展示的文件快照', () => {
    const [descriptor] = extractMessageFileChangeDescriptors({
      blocks: [
        {
          type: 'tool-call',
          toolCallId: 'tool-write',
          toolName: 'write',
          args: { path: 'README.md', content: '# Workbench\n' },
          result: { changed: true, created: true, path: 'README.md' },
        },
      ],
    } as Parameters<typeof extractMessageFileChangeDescriptors>[0])

    expect(descriptor).toMatchObject({
      changeId: 'inline:tool-write:README.md',
      path: 'README.md',
      created: true,
      toolCallId: 'tool-write',
      preview: {
        beforeContent: '',
        afterContent: '# Workbench\n',
      },
    })
  })

  test('产品组合层规范化 Workbench 私有会话 scope', () => {
    expect(createWorkbenchChatSurfaceScope('  /workspace/velaros  ')).toEqual({
      surface: 'workbench',
      projectRoot: '/workspace/velaros',
    })
  })

  test('Desktop adapter 把浏览器 workspace 工具协议投影为产品激活 token', () => {
    expect(
      resolveWorkbenchBrowserActivationToken([
        {
          id: 'assistant-1',
          role: 'assistant',
          timestamp: 1,
          blocks: [
            {
              type: 'tool-call',
              toolCallId: 'switch-browser-1',
              toolName: 'workbench_switch_workspace',
              args: {},
              result: { activeSpace: 'browser' },
              effects: { browserContextChanged: true },
            },
          ],
        },
      ] as Parameters<typeof resolveWorkbenchBrowserActivationToken>[0])
    ).toBe('switch-browser-1')

    expect(
      resolveWorkbenchBrowserActivationToken([
        {
          id: 'assistant-2',
          role: 'assistant',
          timestamp: 2,
          blocks: [
            {
              type: 'tool-call',
              toolCallId: 'switch-project-1',
              toolName: 'workbench_switch_workspace',
              args: {},
              result: { activeSpace: 'project' },
              effects: { browserContextChanged: true },
            },
          ],
        },
      ] as Parameters<typeof resolveWorkbenchBrowserActivationToken>[0])
    ).toBeNull()
  })

  test('快捷键冲突检测属于 Workbench 产品模型', () => {
    const conflicts = buildWorkbenchKeymapConflicts({
      ...DEFAULT_WORKBENCH_KEYBOARD_SHORTCUT_MAP,
      'quick-open': 'Mod+K',
      'save-current': 'mod+k',
    })

    expect(conflicts).toEqual([
      {
        shortcut: 'mod+k',
        actions: ['quick-open', 'save-current'],
      },
    ])
  })

  test('CodeGraph 可用性由产品模型读取资源目录状态', () => {
    expect(
      isCodeGraphResourceAvailable({
        generatedAt: 1,
        plugins: [{ id: 'codegraph', status: 'available' }],
      } as Parameters<typeof isCodeGraphResourceAvailable>[0])
    ).toBe(true)
  })
})
