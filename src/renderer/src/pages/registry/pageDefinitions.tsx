import { lazy, Suspense } from 'react'
import { ArchiveIcon } from '@phosphor-icons/react/dist/csr/Archive'
import { ChartLineUpIcon } from '@phosphor-icons/react/dist/csr/ChartLineUp'
import { ChatCircleTextIcon } from '@phosphor-icons/react/dist/csr/ChatCircleText'
import { GearSixIcon } from '@phosphor-icons/react/dist/csr/GearSix'
import { QueueIcon } from '@phosphor-icons/react/dist/csr/Queue'
import { UserCircleIcon } from '@phosphor-icons/react/dist/csr/UserCircle'
import { UsersThreeIcon } from '@phosphor-icons/react/dist/csr/UsersThree'

import { ChatConversationSkeleton } from '@velaros-ai/ui/conversation'

import { definePage, type PageDefinition } from './pageTypes'

const LazyChatPage = lazy(() => import('../ChatPage'))
const LazyTeamsPage = lazy(() => import('../TeamsPage'))
const LazyTasksPage = lazy(() => import('../TasksPage'))
const LazyPeoplePage = lazy(() => import('../PeoplePage'))
const LazyProfilePage = lazy(() => import('../ProfilePage'))
const LazyTokenUsagePage = lazy(() => import('../TokenUsagePage'))
const LazyArchivePage = lazy(() => import('../ArchivePage'))
const LazySettingsPage = lazy(() => import('../SettingsPage'))

export const PageDefinitionList = [
  definePage({
    id: 'teams',
    path: '/teams',
    labelKey: 'teams.title',
    icon: UsersThreeIcon,
    order: 10,
    showInSidebar: true,
    render: ({ chat }) => (
      <Suspense fallback={<ChatConversationSkeleton />}>
        <LazyTeamsPage
          conversationRefreshKey={chat.conversationVersion}
          onOpenSettingsLocation={chat.onOpenSettingsLocation}
          debugOpen={chat.debugOpen}
          onDebugOpenChange={chat.onDebugOpenChange}
        />
      </Suspense>
    ),
  }),
  definePage({
    id: 'chat',
    path: '/chat',
    labelKey: 'common.chat',
    icon: ChatCircleTextIcon,
    order: 0,
    showInSidebar: true,
    render: ({ chat }) => (
      <Suspense fallback={<ChatConversationSkeleton />}>
        <LazyChatPage
          conversationRefreshKey={chat.conversationVersion}
          browserStartPageActive={chat.browserStartPageActive}
          onCloseBrowserStartPage={chat.onCloseBrowserStartPage}
          onOpenBrowserStartPage={chat.onOpenBrowserStartPage}
          onBrowserLayoutActiveChange={chat.onBrowserLayoutActiveChange}
          onOpenSettingsLocation={chat.onOpenSettingsLocation}
          debugOpen={chat.debugOpen}
          onDebugOpenChange={chat.onDebugOpenChange}
        />
      </Suspense>
    ),
  }),
  definePage({
    id: 'people',
    path: '/people',
    labelKey: 'people.title',
    icon: UsersThreeIcon,
    order: 5,
    showInSidebar: true,
    render: () => (
      <Suspense fallback={null}>
        <LazyPeoplePage />
      </Suspense>
    ),
  }),
  definePage({
    id: 'tasks',
    path: '/tasks',
    labelKey: 'tasksPage.backgroundTitle',
    icon: QueueIcon,
    order: 20,
    showInSidebar: true,
    render: () => (
      <Suspense fallback={null}>
        <LazyTasksPage />
      </Suspense>
    ),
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
    id: 'token-usage',
    path: '/account/token-usage',
    labelKey: 'account.tokenUsageTitle',
    icon: ChartLineUpIcon,
    order: 45,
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
