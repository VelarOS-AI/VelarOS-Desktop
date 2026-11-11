import assert from 'node:assert/strict'
import { test } from 'node:test'

import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { mock } from 'bun:test'

import type {
  SidebarNavigationControl,
  SidebarSessionListControl,
} from '@/components/shell/sidebar/sidebarSessionList.shared'
import {
  toSidebarFolderGroups,
  toVisibleChatSessionListItems,
} from '@/hooks/chat/runtime/hooks/useChat/chatSessionListItems.pure'
import { createFreshFolder } from '@/hooks/chat/state/session/chatSessionFactories'
import { PageIds } from '@/pages/registry/pageTypes'

void test('原会话列表保留导航与三类创建，人才和团队仅增加独立入口', async () => {
  const initial = createFreshFolder({
    space: 'project',
    projectRef: '/work/Mars',
    title: 'Mars',
  })
  const folder = initial.folder
  const session = { ...initial.session, personId: null }
  folder.title = 'Mars'
  const events: string[] = []
  let list!: SidebarSessionListControl
  let listRendered = false
  let navigation!: SidebarNavigationControl
  const noop = (): void => {}
  await mock.module('@/hooks/chat/runtime/hooks/useChat', () => ({
    useChatSessionList: () => ({
      sessions: toVisibleChatSessionListItems([session], [folder]),
      folderGroups: toSidebarFolderGroups([session], [folder]),
      activeSessionId: session.id,
      activeMemberSessionId: session.id,
      isStreaming: false,
      deletingSessionId: null,
      renameSession: () => true,
      clearActiveSessionSelection: () => {
        events.push('clear')
      },
      startNewChat: () => {
        events.push('new-chat')
        return 'new-chat'
      },
      startNewFolder: () => {
        events.push('new-folder')
        return 'new-folder'
      },
      selectSession: (folderId: string) => events.push(`select:${folderId}`),
      addWorkspaceToFolder: async (folderId: string, space: string) => {
        events.push(`add:${folderId}:${space}`)
        return true
      },
      reorderSidebarFolders: noop,
      moveSidebarFolderMember: noop,
      setSidebarFolderPinned: noop,
      setSidebarFolderMemberPinned: noop,
      archiveSession: noop,
      archiveWorkspace: noop,
    }),
  }))
  await mock.module('@/components/shell/sidebar/SidebarSessionList', () => ({
    SidebarSessionList: ({ control }: { control: SidebarSessionListControl }) => {
      list = control
      listRendered = true
      return null
    },
  }))
  await mock.module('@/components/shell/sidebar/SidebarNavigation', () => ({
    SidebarNavigation: ({ control }: { control: SidebarNavigationControl }) => {
      navigation = control
      return null
    },
  }))
  await mock.module('@/components/shell/sidebar/SidebarHeader', () => ({
    SidebarHeader: () => null,
  }))
  await mock.module('@/components/shell/sidebar/SidebarAccountMenu', () => ({
    SidebarAccountMenu: () => null,
  }))
  const { Sidebar } = await import('@/components/shell/Sidebar')
  for (const activePageId of PageIds) {
    listRendered = false
    renderToStaticMarkup(
      createElement(Sidebar, {
        control: {
          activePageId,
          collapsed: false,
          onToggleSidebar: noop,
          onNavigate: (page) => {
            events.push(`nav:${page}`)
          },
        },
      })
    )
    assert(listRendered)
    const current: SidebarSessionListControl = list
    assert.deepEqual(
      current.folderGroups.map((group) => group.folderId),
      [folder.id]
    )
    assert.deepEqual(
      current.sessions.map((item) => item.memberSessionId),
      [session.id]
    )
    assert.equal(current.activeSessionVisible, activePageId === 'chat')
    assert.equal(navigation.pages[0]!.id, 'chat')
    assert(navigation.pages.some((page) => page.id === 'people'))
    assert(navigation.pages.some((page) => page.id === 'teams'))
  }
  renderToStaticMarkup(
    createElement(Sidebar, {
      control: {
        activePageId: 'chat',
        collapsed: false,
        onToggleSidebar: noop,
        onNavigate: (page) => {
          events.push(`nav:${page}`)
        },
      },
    })
  )
  assert(listRendered)
  const manualList: SidebarSessionListControl = list
  assert.equal(manualList.actions.onStartNewFolder('用户文件夹'), 'new-folder')
  assert.deepEqual(events.splice(0), ['new-folder'])
  manualList.actions.onAddWorkspaceToFolder(folder.id, 'browser')
  await Promise.resolve()
  assert.deepEqual(events.splice(0), [`add:${folder.id}:browser`, 'nav:chat'])
  manualList.actions.onNavigateChat()
  assert.deepEqual(events.splice(0), ['nav:chat'])
  navigation.onNavigate('chat')
  assert.deepEqual(events, ['clear', 'nav:chat'])
})
