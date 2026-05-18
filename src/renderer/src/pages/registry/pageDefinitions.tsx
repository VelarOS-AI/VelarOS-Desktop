import { lazy, Suspense } from 'react'
import {
  BrainIcon,
  ChatCircleTextIcon,
  CodeIcon,
  GearSixIcon,
  PaletteIcon,
  SquaresFourIcon,
} from '@phosphor-icons/react'

import { ChatConversationSkeleton } from '@components/chat/conversation/cards/ChatConversationSkeleton'

import { definePage, type PageDefinition } from './pageTypes'

const LazyChatPage = lazy(async () => {
  const module = await import('../ChatPage')
  return { default: module.ChatPage }
})

const LazyWorkbenchPage = lazy(async () => {
  const module = await import('../WorkbenchPage')
  return { default: module.WorkbenchPage }
})

const LazyMemoryPage = lazy(async () => {
  const module = await import('../MemoryPage')
  return { default: module.MemoryPage }
})

const LazyDevConsolePage = lazy(async () => {
  const module = await import('../DevConsolePage')
  return { default: module.default }
})

const LazyComponentLibraryPage = lazy(async () => {
  const module = await import('../ComponentLibraryPage')
  return { default: module.ComponentLibraryPage }
})

const LazySettingsPage = lazy(async () => {
  const module = await import('../SettingsPage')
  return { default: module.SettingsPage }
})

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
    icon: BrainIcon,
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
    icon: SquaresFourIcon,
    order: 30,
    showInSidebar: true,
    devGate: 'debugFeatures',
    sessionKind: 'dev',
    render: ({ devConsole }) => (
      <Suspense fallback={<ChatConversationSkeleton />}>
        <LazyDevConsolePage
          debugOpen={devConsole.debugOpen}
          onDebugOpenChange={devConsole.onDebugOpenChange}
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
