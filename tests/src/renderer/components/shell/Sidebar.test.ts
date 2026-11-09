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
  aggregateFolderListItems,
  toSidebarFolderGroups,
} from '@/hooks/chat/runtime/hooks/useChat/chatSessionListItems.pure'
import { createFreshFolder } from '@/hooks/chat/state/session/chatSessionFactories'
import { PageIds } from '@/pages/registry/pageTypes'

void test('all pages retain person execution sessions and distinguish team creation from member navigation', async () => {
  const initial = createFreshFolder({
    space: 'project',
    projectRef: '/work/Mars',
    title: 'Mars',
  })
  const folder = initial.folder
  const session = { ...initial.session, personId: 'e9212aa1-3122-4413-b75e-3cc7ca6adaad' }
  folder.title = 'Mars'
  const events: string[] = []
  let list!: SidebarSessionListControl
  let navigation!: SidebarNavigationControl
  const noop = (): void => {}
  await mock.module('@/hooks/chat/runtime/hooks/useChat', () => ({
    useChatSessionList: () => ({
      sessions: aggregateFolderListItems([session], [folder]),
      folderGroups: toSidebarFolderGroups([session], [folder]),
      activeSessionId: folder.id,
      activeMemberSessionId: session.id,
      isStreaming: false,
      deletingSessionId: null,
      renameSession: () => true,
      clearActiveSessionSelection: () => {
        events.push('clear')
      },
      startNewFolder: () => {
        events.push('new-folder')
        return 'new-folder'
      },
      selectSession: (folderId: string) => events.push(`select:${folderId}`),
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
    assert.deepEqual(
      list.folderGroups.map((group) => group.folderId),
      [folder.id]
    )
    assert.deepEqual(
      list.sessions.map((item) => item.memberSessionId),
      [session.id]
    )
    assert.equal(list.activeSessionVisible, activePageId === 'chat')
    assert.deepEqual(
      navigation.pages.map((page) => page.id),
      ['chat', 'people', 'tasks', 'settings']
    )
  }
  assert.equal(list.actions.onStartNewFolder(), 'new-folder')
  assert.deepEqual(events.splice(0), ['new-folder', 'nav:people'])
  list.actions.onAddPersonToFolder(folder.id)
  assert.deepEqual(events.splice(0), [`select:${folder.id}`, 'nav:people'])
  list.actions.onNavigateChat()
  assert.deepEqual(events.splice(0), ['nav:chat'])
  navigation.onNavigate('chat')
  assert.deepEqual(events, ['clear', 'nav:chat'])
})
