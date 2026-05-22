import { lazy, Suspense } from 'react'
import {
  ChatCircleTextIcon,
  CodeIcon,
  DatabaseIcon,
  GearSixIcon,
  PaletteIcon,
  TerminalWindowIcon,
} from '@phosphor-icons/react'

import { ChatConversationSkeleton } from '@components/chat/conversation/cards/ChatConversationSkeleton'

import { definePage, type PageDefinition } from './pageTypes'

const LazyChatPage = lazy(() => import('../ChatPage'))
const LazyWorkbenchPage = lazy(() => import('../WorkbenchPage'))
const LazyMemoryPage = lazy(() => import('../MemoryPage'))
const LazyDevConsolePage = lazy(() => import('../DevConsolePage'))
const LazyComponentLibraryPage = lazy(() => import('../ComponentLibraryPage'))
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
          key={chat.conversationVersion}
          onOpenSettingsLocation={chat.onOpenSettingsLocation}
          onBrowserLayoutActiveChange={chat.onBrowserLayoutActiveChange}
          debugOpen={chat.debugOpen}
          onDebugOpenChange={chat.onDebugOpenChange}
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
    id: 'devConsole',
    path: '/dev-console',
    labelKey: 'common.devConsole',
    icon: TerminalWindowIcon,
    order: 30,
    showInSidebar: true,
    devGate: 'debugFeatures',
    sessionKind: 'dev',
    render: ({ devConsole }) => (
      <Suspense fallback={<ChatConversationSkeleton />}>
        <LazyDevConsolePage
          debugOpen={devConsole.debugOpen}
          onBrowserLayoutActiveChange={devConsole.onBrowserLayoutActiveChange}
          onDebugOpenChange={devConsole.onDebugOpenChange}
          onOpenSettingsLocation={devConsole.onOpenSettingsLocation}
        />
      </Suspense>
    ),
  }),
  definePage({
    id: 'componentLibrary',
    path: '/component-library',
    labelKey: 'common.componentLibrary',
    icon: PaletteIcon,
    order: 40,
    showInSidebar: true,
    devGate: 'debugFeatures',
    render: () => (
      <Suspense fallback={null}>
        <LazyComponentLibraryPage />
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
