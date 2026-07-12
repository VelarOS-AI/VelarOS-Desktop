import { lazy, Suspense } from 'react'
import {
  ArchiveIcon,
  ChartDonutIcon,
  ChartLineUpIcon,
  ChatCircleTextIcon,
  CodeIcon,
  DatabaseIcon,
  GearSixIcon,
  ListChecksIcon,
} from '@phosphor-icons/react'

import { ChatConversationSkeleton } from '@components/chat/conversation/cards/ChatConversationSkeleton'

import TasksPage from '../TasksPage'

import { definePage, type PageDefinition } from './pageTypes'

const LazyChatPage = lazy(() => import('../ChatPage'))
const LazyWorkbenchPage = lazy(() => import('../WorkbenchPage'))
const LazyMemoryPage = lazy(() => import('../MemoryPage'))
const LazyAccountUsagePage = lazy(() => import('../AccountUsagePage'))
const LazyTokenUsagePage = lazy(() => import('../TokenUsagePage'))
const LazyArchivePage = lazy(() => import('../ArchivePage'))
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
    // 全局记忆入口展示完整记忆库；文件夹里的记忆成员继续承载会话级视图。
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
    render: () => <TasksPage />,
  }),
  definePage({
    id: 'archive',
    path: '/archive',
    labelKey: 'archive.title',
    icon: ArchiveIcon,
    order: 40,
    showInSidebar: false,
    render: () => (
      <Suspense fallback={null}>
        <LazyArchivePage />
      </Suspense>
    ),
  }),
  definePage({
    id: 'usage',
    path: '/account/usage',
    labelKey: 'account.usageTitle',
    icon: ChartDonutIcon,
    order: 45,
    showInSidebar: false,
    render: () => (
      <Suspense fallback={null}>
        <LazyAccountUsagePage />
      </Suspense>
    ),
  }),
  definePage({
    id: 'token-usage',
    path: '/account/token-usage',
    labelKey: 'account.tokenUsageTitle',
    icon: ChartLineUpIcon,
    order: 46,
    showInSidebar: false,
    render: () => (
      <Suspense fallback={null}>
        <LazyTokenUsagePage />
      </Suspense>
    ),
  }),
  definePage({
    id: 'settings',
    path: '/settings',
    labelKey: 'common.settings',
    icon: GearSixIcon,
    order: 50,
    showInSidebar: false,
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
