import { lazy, Suspense } from 'react'
import { DesktopModPages } from '@mods/rendererCatalog'
import {
  ArchiveIcon,
  ChartLineUpIcon,
  ChatCircleTextIcon,
  GearSixIcon,
  PuzzlePieceIcon,
  QueueIcon,
  UserCircleIcon,
} from '@phosphor-icons/react'
import { ChatConversationSkeleton } from '@velaros-ai/ui/conversation'

import { definePage, type PageDefinition } from './pageTypes'

const LazyChatPage = lazy(() => import('../ChatPage'))
const LazyTasksPage = lazy(() => import('../TasksPage'))
const LazyProfilePage = lazy(() => import('../ProfilePage'))
const LazyTokenUsagePage = lazy(() => import('../TokenUsagePage'))
const LazyArchivePage = lazy(() => import('../ArchivePage'))
const LazyModsPage = lazy(() => import('../ModsPage'))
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
  ...DesktopModPages,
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
    id: 'mods',
    path: '/mods',
    labelKey: 'modsPage.title',
    icon: PuzzlePieceIcon,
    order: 46,
    showInSidebar: false,
    render: () => (
      <Suspense fallback={null}>
        <LazyModsPage />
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
