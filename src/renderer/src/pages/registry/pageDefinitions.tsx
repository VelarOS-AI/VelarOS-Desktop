import { lazy, Suspense } from 'react'
import {
  ChatCircleTextIcon,
  CodeIcon,
  DatabaseIcon,
  GearSixIcon,
  ListChecksIcon,
  TerminalWindowIcon,
} from '@phosphor-icons/react'

import { ChatConversationSkeleton } from '@components/chat/conversation/cards/ChatConversationSkeleton'

import { definePage, type PageDefinition } from './pageTypes'

const LazyChatPage = lazy(() => import('../ChatPage'))
const LazyWorkbenchPage = lazy(() => import('../WorkbenchPage'))
const LazyMemoryPage = lazy(() => import('../MemoryPage'))
const LazyTasksPage = lazy(() => import('../TasksPage'))
const LazySettingsPage = lazy(() => import('../SettingsPage'))

export const PageDefinitionList = [
  definePage({
    id: 'chat',
    path: '/chat',
    labelKey: 'common.chat',
    icon: ChatCircleTextIcon,
    order: 0,
    showInSidebar: true,
    sessionKind: 'chat',
    render: ({ chat }) => (
      <Suspense fallback={<ChatConversationSkeleton />}>
        <LazyChatPage
          conversationRefreshKey={chat.conversationVersion}
          browserStartPageActive={chat.browserStartPageActive}
          onOpenSettingsLocation={chat.onOpenSettingsLocation}
          onCloseBrowserStartPage={chat.onCloseBrowserStartPage}
          onBrowserLayoutActiveChange={chat.onBrowserLayoutActiveChange}
          debugOpen={chat.debugOpen}
          onDebugOpenChange={chat.onDebugOpenChange}
          onOpenBrowserStartPage={chat.onOpenBrowserStartPage}
        />
      </Suspense>
    ),
  }),
  definePage({
    id: 'workbench',
    path: '/workbench',
    labelKey: 'common.workbench',
    icon: CodeIcon,
    order: 10,
    showInSidebar: true,
    render: () => (
      <Suspense fallback={null}>
        <LazyWorkbenchPage />
      </Suspense>
    ),
  }),
  definePage({
    id: 'memory',
    path: '/memory',
    labelKey: 'common.memory',
    icon: DatabaseIcon,
    order: 20,
    showInSidebar: true,
    render: () => (
      <Suspense fallback={null}>
        <LazyMemoryPage />
      </Suspense>
    ),
  }),
  definePage({
    id: 'tasks',
    path: '/tasks',
    labelKey: 'common.tasks',
    icon: ListChecksIcon,
    order: 25,
    showInSidebar: true,
    render: () => (
      <Suspense fallback={null}>
        <LazyTasksPage />
      </Suspense>
    ),
  }),
  definePage({
    id: 'devWorkbench',
    path: '/dev-workbench',
    labelKey: 'common.devWorkbench',
    icon: TerminalWindowIcon,
    order: 30,
    showInSidebar: true,
    sessionKind: 'dev',
    render: ({ chat }) => (
      <Suspense fallback={<ChatConversationSkeleton />}>
        <LazyChatPage
          conversationRefreshKey={chat.conversationVersion}
          browserStartPageActive={chat.browserStartPageActive}
          agentSurfaceId="dev-workbench"
          developerContext="dev-workbench"
          onOpenSettingsLocation={chat.onOpenSettingsLocation}
          onCloseBrowserStartPage={chat.onCloseBrowserStartPage}
          onBrowserLayoutActiveChange={chat.onBrowserLayoutActiveChange}
          debugOpen={chat.debugOpen}
          onDebugOpenChange={chat.onDebugOpenChange}
          onOpenBrowserStartPage={chat.onOpenBrowserStartPage}
        />
      </Suspense>
    ),
  }),
  definePage({
    id: 'settings',
    path: '/settings',
    labelKey: 'common.settings',
    icon: GearSixIcon,
    order: 50,
    showInSidebar: true,
    render: ({ settings }) => (
      <Suspense fallback={null}>
        <LazySettingsPage
          requestedTab={settings.requestedTab}
          requestedFocus={settings.requestedFocus}
          requestedKey={settings.requestedKey}
        />
      </Suspense>
    ),
  }),
] satisfies readonly PageDefinition[]
