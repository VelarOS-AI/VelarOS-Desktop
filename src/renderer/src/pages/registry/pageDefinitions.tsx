import { lazy, Suspense } from 'react'
import {
  ArchiveIcon,
  ChartDonutIcon,
  ChartLineUpIcon,
  ChatCircleTextIcon,
  CodeIcon,
  GearSixIcon,
  ListChecksIcon,
  UserCircleIcon,
} from '@phosphor-icons/react'

import { ChatConversationSkeleton } from '@components/chat/conversation/cards/ChatConversationSkeleton'

import TasksPage from '../TasksPage'

import { definePage, type PageDefinition } from './pageTypes'

const LazyChatPage = lazy(() => import('../ChatPage'))
const LazyWorkbenchPage = lazy(() => import('../WorkbenchPage'))
const LazyAccountUsagePage = lazy(() => import('../AccountUsagePage'))
const LazyProfilePage = lazy(() => import('../ProfilePage'))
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
    id: 'profile',
    path: '/account/profile',
    labelKey: 'account.profileTitle',
    icon: UserCircleIcon,
    order: 44,
    showInSidebar: false,
    render: () => (
      <Suspense fallback={null}>
        <LazyProfilePage />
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
