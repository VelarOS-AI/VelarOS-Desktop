import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'
import type { ChatMessage } from '@velaros/core/types'
import type * as ChatTranscriptWindowModule from '../../../renderer/src/hooks/chat/conversation/useChatTranscriptWindow'

import {
  findNextSectionTop,
  findPreviousSectionTop,
  resolveSectionNavigationTargetTop,
} from '../../../renderer/src/utils/dom/scrollBehavior.utils'

const TestDir = dirname(fileURLToPath(import.meta.url))
const ChatScrollNavigatorSourcePath = resolve(
  TestDir,
  '../../../renderer/src/components/chat/conversation/layout/ChatScrollNavigator.tsx'
)
const ChatConversationPaneSourcePath = resolve(
  TestDir,
  '../../../renderer/src/components/chat/conversation/layout/ChatConversationPane.tsx'
)
const ChatTranscriptSourcePath = resolve(
  TestDir,
  '../../../renderer/src/components/chat/conversation/layout/ChatTranscript.tsx'
)
const ChatTranscriptWindowSourcePath = resolve(
  TestDir,
  '../../../renderer/src/hooks/chat/conversation/useChatTranscriptWindow.ts'
)
const ChatMessagePagingSourcePath = resolve(
  TestDir,
  '../../../renderer/src/hooks/chat/runtime/hooks/useChatMessagePaging.ts'
)
const ChatTranscriptModelSourcePath = resolve(
  TestDir,
  '../../../renderer/src/hooks/chat/conversation/useChatConversationTranscriptModel.ts'
)
const ScrollBehaviorUtilsSourcePath = resolve(
  TestDir,
  '../../../renderer/src/utils/dom/scrollBehavior.utils.ts'
)
const PackageJsonPath = resolve(TestDir, '../../../../package.json')

function createTranscriptMessages(count: number): ChatMessage[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `message-${index}`,
    role: index % 10 === 0 ? 'user' : 'assistant',
    blocks: [],
    timestamp: index,
  }))
}

test('chat conversation older-message sentinel waits until initial bottom scroll settles', async () => {
  const module = await import(
    '../../../renderer/src/utils/chat/chatConversationScroll.utils'
  ).catch(() => ({}))
  const shouldObserveOlderMessageSentinel = (
    module as {
      shouldObserveOlderMessageSentinel?: (input: {
        hasOlderMessages: boolean
        hasLoadHandler: boolean
        initialBottomScrollSettled: boolean
      }) => boolean
    }
  ).shouldObserveOlderMessageSentinel

  assert.equal(typeof shouldObserveOlderMessageSentinel, 'function')
  assert.equal(
    shouldObserveOlderMessageSentinel?.({
      hasOlderMessages: true,
      hasLoadHandler: true,
      initialBottomScrollSettled: false,
    }),
    false
  )
  assert.equal(
    shouldObserveOlderMessageSentinel?.({
      hasOlderMessages: true,
      hasLoadHandler: true,
      initialBottomScrollSettled: true,
    }),
    true
  )
})

test('chat scroll navigator resolves adjacent section anchors without reverse cloning', () => {
  const metrics = [{ top: 0 }, { top: 100 }, { top: 220 }]
  const source = readFileSync(ChatScrollNavigatorSourcePath, 'utf8')

  assert.equal(findPreviousSectionTop(metrics, 150, 12), 100)
  assert.equal(findNextSectionTop(metrics, 150, 12), 220)
  assert.equal(findPreviousSectionTop(metrics, 10, 12), undefined)
  assert.equal(findNextSectionTop(metrics, 240, 12), undefined)
  assert.equal(/\[\s*\.\.\.metrics\s*\]\.reverse\(\)\.find/u.test(source), false)
})

test('chat scroll navigator lands on the exact section top without a fixed offset', () => {
  const metrics = [{ top: 0 }, { top: 100 }, { top: 220 }]
  const source = readFileSync(ChatScrollNavigatorSourcePath, 'utf8')

  assert.equal(
    resolveSectionNavigationTargetTop({
      direction: 'next',
      currentScrollTop: 0,
      maxScrollTop: 300,
      metrics,
      snapThreshold: 12,
    }),
    100
  )
  assert.equal(
    resolveSectionNavigationTargetTop({
      direction: 'previous',
      currentScrollTop: 100,
      maxScrollTop: 300,
      metrics,
      snapThreshold: 12,
    }),
    0
  )
  assert.doesNotMatch(source, /SECTION_LANDING_RAISE/u)
})

test('chat transcript renders a windowed message slice instead of virtualizing', () => {
  const packageJson = readFileSync(PackageJsonPath, 'utf8')
  const pane = readFileSync(ChatConversationPaneSourcePath, 'utf8')
  const transcript = readFileSync(ChatTranscriptSourcePath, 'utf8')

  // 不再依赖通用虚拟化库，改为窗口化全量渲染。
  assert.doesNotMatch(packageJson, /"@tanstack\/react-virtual"/u)
  assert.doesNotMatch(transcript, /useVirtualizer/u)
  assert.doesNotMatch(transcript, /react-virtual/u)
  assert.doesNotMatch(transcript, /measureElement/u)
  assert.doesNotMatch(transcript, /directDomUpdates/u)
  assert.doesNotMatch(transcript, /getVirtualItems/u)

  // 渲染收到的窗口切片（纯 map）。
  assert.match(transcript, /messages\.map\(\(message\)/u)

  // pane 通过窗口 hook 喂入切片并保留导航 handle。
  assert.match(pane, /useChatTranscriptWindow/u)
  assert.match(pane, /messages=\{windowMessages\}/u)
  assert.match(pane, /pinnedMessageId:\s*isStreaming \? streamingAssistantMessageId : null/u)
  assert.match(pane, /isWindowAtLoadedTop/u)
  assert.match(pane, /transcriptNavigationRef=\{transcriptNavigationRef\}/u)
  // 滚动容器由 ScrollArea/useScrollToBottom 拥有，transcript 不再接管虚拟滚动。
  assert.doesNotMatch(pane, /scrollContainerRef=\{scrollRef\}/u)
})

test('transcript window hook owns section-aligned navigation and older loading', () => {
  const windowHook = readFileSync(ChatTranscriptWindowSourcePath, 'utf8')

  // 节对齐窗口。
  assert.match(windowHook, /computeSectionStarts/u)
  assert.match(windowHook, /WindowMessageBudget/u)
  assert.match(windowHook, /deriveWindowRange/u)
  assert.match(windowHook, /previousSectionStart/u)

  // 导航 handle：与右侧 ChatScrollNavigator 对接。
  assert.match(windowHook, /getSectionState/u)
  assert.match(windowHook, /getSectionMetrics/u)
  assert.match(windowHook, /scrollToSection/u)
  assert.match(windowHook, /scrollToEdge/u)

  // 已加载顶端才触发磁盘翻页。
  assert.match(windowHook, /isWindowAtLoadedTop/u)
  assert.match(windowHook, /onLoadOlderMessages/u)
})

test('transcript window keeps the active streaming message mounted while browsing older sections', async () => {
  const module = (await import(
    '../../../renderer/src/hooks/chat/conversation/useChatTranscriptWindow'
  )) as typeof ChatTranscriptWindowModule & {
    resolveChatTranscriptWindowMessages?: (input: {
      messages: ReturnType<typeof createTranscriptMessages>
      state: { followEnd: boolean; anchorIndex: number }
      pinnedMessageId?: string
    }) => ReturnType<typeof createTranscriptMessages>
  }
  const resolveChatTranscriptWindowMessages = module.resolveChatTranscriptWindowMessages

  assert.equal(typeof resolveChatTranscriptWindowMessages, 'function')

  const messages = createTranscriptMessages(100)
  const anchoredWindow = resolveChatTranscriptWindowMessages!({
    messages,
    state: { followEnd: false, anchorIndex: 0 },
  })
  assert.equal(
    anchoredWindow.some((message) => message.id === 'message-99'),
    false
  )

  const pinnedWindow = resolveChatTranscriptWindowMessages!({
    messages,
    state: { followEnd: false, anchorIndex: 0 },
    pinnedMessageId: 'message-99',
  })

  assert.equal(pinnedWindow[0]?.id, 'message-0')
  assert.equal(pinnedWindow.at(-1)?.id, 'message-99')
})

test('chat scroll navigator consumes the transcript navigation handle', () => {
  const navigator = readFileSync(ChatScrollNavigatorSourcePath, 'utf8')

  assert.match(navigator, /transcriptNavigationRef/u)
  assert.match(navigator, /getSectionMetrics/u)
  assert.match(navigator, /getSectionState/u)
  assert.match(navigator, /scrollToSection/u)
  assert.match(navigator, /scrollToEdge\('top'\)/u)
  assert.match(navigator, /scrollToEdge\('bottom'\)/u)
  assert.match(navigator, /transcriptNavigationRef\?\.current\?\.getSectionState/u)
})

test('older-message prepend state updates run in a transition', () => {
  const paging = readFileSync(ChatMessagePagingSourcePath, 'utf8')

  assert.match(paging, /startTransition/u)
  assert.match(paging, /startTransition\(\(\)\s*=>\s*\{/u)
  assert.match(paging, /applyOlderMessagesToWorkspaceContext\(prev,/u)
})

test('chat transcript model derives message indexes with a shared pass', () => {
  const transcriptModel = readFileSync(ChatTranscriptModelSourcePath, 'utf8')

  assert.match(transcriptModel, /buildChatTranscriptDerivedIndexes/u)
  assert.doesNotMatch(transcriptModel, /findLatestAssistantConversationMessage/u)
  assert.doesNotMatch(transcriptModel, /const assistantQuestionMap = useMemo/u)
  assert.doesNotMatch(transcriptModel, /const guidedInputMessageIds = useMemo/u)
  assert.doesNotMatch(transcriptModel, /const activeAwaitingInputMessageId = useMemo/u)
})

test('renderer scroll behavior utility stays browser-safe', () => {
  const source = readFileSync(ScrollBehaviorUtilsSourcePath, 'utf8')

  assert.doesNotMatch(source, /from\s+['"]@velaros\/core['"]/u)
  assert.doesNotMatch(source, /node:fs/u)
})
