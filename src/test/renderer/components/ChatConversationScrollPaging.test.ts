import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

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

test('virtual older-message load gate re-arms when prepended history changes the first key', async () => {
  const module = await import(
    '../../../renderer/src/utils/chat/chatConversationScroll.utils'
  ).catch(() => ({}))
  const resolveVirtualOlderMessageLoadGate = (
    module as {
      resolveVirtualOlderMessageLoadGate?: (input: {
        canLoad: boolean
        gateArmed: boolean
        hasLoadHandler: boolean
        isLoading: boolean
        isWithinPreloadWindow: boolean
        lastLoadKey: Nullable<string>
        loadKey: string
      }) => {
        nextGateArmed: boolean
        nextLastLoadKey: Nullable<string>
        shouldLoad: boolean
      }
    }
  ).resolveVirtualOlderMessageLoadGate

  assert.equal(typeof resolveVirtualOlderMessageLoadGate, 'function')

  const first = resolveVirtualOlderMessageLoadGate?.({
    canLoad: true,
    gateArmed: true,
    hasLoadHandler: true,
    isLoading: false,
    isWithinPreloadWindow: true,
    lastLoadKey: null,
    loadKey: 'first:a',
  })
  assert.deepEqual(first, {
    nextGateArmed: false,
    nextLastLoadKey: 'first:a',
    shouldLoad: true,
  })

  assert.equal(
    resolveVirtualOlderMessageLoadGate?.({
      canLoad: true,
      gateArmed: first?.nextGateArmed ?? false,
      hasLoadHandler: true,
      isLoading: false,
      isWithinPreloadWindow: true,
      lastLoadKey: first?.nextLastLoadKey ?? null,
      loadKey: 'first:a',
    }).shouldLoad,
    false
  )

  const prepended = resolveVirtualOlderMessageLoadGate?.({
    canLoad: true,
    gateArmed: false,
    hasLoadHandler: true,
    isLoading: false,
    isWithinPreloadWindow: true,
    lastLoadKey: 'first:a',
    loadKey: 'first:b',
  })
  assert.deepEqual(prepended, {
    nextGateArmed: false,
    nextLastLoadKey: 'first:b',
    shouldLoad: true,
  })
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

test('chat transcript virtualizes the main conversation viewport', () => {
  const packageJson = readFileSync(PackageJsonPath, 'utf8')
  const pane = readFileSync(ChatConversationPaneSourcePath, 'utf8')
  const transcript = readFileSync(ChatTranscriptSourcePath, 'utf8')

  assert.match(packageJson, /"@tanstack\/react-virtual"/u)
  assert.match(pane, /scrollContainerRef=\{scrollRef\}/u)
  assert.match(pane, /transcriptNavigationRef=\{transcriptNavigationRef\}/u)
  assert.match(pane, /canLoadOlderMessages=\{canTriggerOlderLoad\}/u)
  assert.match(pane, /onLoadOlderMessages=\{onLoadOlderMessages\}/u)
  assert.match(pane, /shouldUseVirtualOlderLoad\s*=\s*visibleMessages\.length\s*>\s*20/u)
  assert.match(pane, /enableOlderMessageSentinel:\s*!shouldUseVirtualOlderLoad/u)
  assert.match(pane, /hasOlderMessages && !shouldUseVirtualOlderLoad/u)
  assert.match(transcript, /useVirtualizer/u)
  assert.match(transcript, /measureElement/u)
  assert.match(transcript, /scrollToOffset/u)
  assert.match(transcript, /scrollToEnd\(\{\s*behavior:\s*'auto'\s*\}\)/u)
  assert.match(transcript, /VirtualEdgeScrollReconcilePasses\s*=\s*4/u)
  assert.match(transcript, /scrollToEdge/u)
  assert.doesNotMatch(transcript, /scrollToIndex\(targetMetric\.index/u)
  assert.match(transcript, /VirtualTopLoaderHeight/u)
  assert.match(transcript, /virtualMessageIndexOffset/u)
  assert.match(transcript, /data-chat-virtual-loader="older"/u)
  assert.match(transcript, /VirtualDataPreloadPx\s*=\s*24000/u)
  assert.match(transcript, /getVirtualItems\(\)\.map/u)
  assert.doesNotMatch(transcript, /buildChatVirtualMessageLayout/u)
  assert.doesNotMatch(transcript, /resolveChatVirtualMessageWindow/u)
  assert.doesNotMatch(transcript, /resolveChatVirtualPrependScrollAdjustment/u)
  assert.doesNotMatch(transcript, /resolveChatVirtualPrependAnchorAdjustment/u)
  assert.doesNotMatch(transcript, /resolveChatVirtualScrollAnchorAdjustment/u)
  assert.match(transcript, /overflowAnchor:\s*'none'/u)
  assert.match(transcript, /isVirtualOlderLoadGateArmedRef/u)
  assert.match(transcript, /lastVirtualOlderLoadKeyRef/u)
  assert.match(transcript, /resolveVirtualOlderMessageLoadGate/u)
  assert.match(transcript, /lastLoadKey:\s*lastVirtualOlderLoadKeyRef\.current/u)
  assert.match(transcript, /loadKey:\s*virtualOlderLoadKey/u)
  assert.doesNotMatch(transcript, /data-chat-virtual-section-anchor/u)
  assert.doesNotMatch(transcript, /VirtualPrependAnchorStablePasses/u)
  assert.doesNotMatch(
    transcript,
    /data-chat-virtual-message=\{messageId\}[\s\S]{0,400}position:\s*'absolute'/u
  )
  assert.doesNotMatch(transcript, /className=\{itemClassName\}\s*data-chat-virtual-message/u)
  assert.doesNotMatch(transcript, /translate3d/u)
  assert.doesNotMatch(transcript, /\{messages\.map\(\(message\)/u)
})

test('chat scroll navigator can use transcript virtualizer sections outside the render window', () => {
  const navigator = readFileSync(ChatScrollNavigatorSourcePath, 'utf8')

  assert.match(navigator, /transcriptNavigationRef/u)
  assert.match(navigator, /getSectionMetrics/u)
  assert.match(navigator, /getSectionState/u)
  assert.match(navigator, /scrollToSection/u)
  assert.match(navigator, /scrollToEdge\('top'\)/u)
  assert.match(navigator, /scrollToEdge\('bottom'\)/u)
  assert.match(navigator, /transcriptNavigationRef\?\.current\?\.getSectionState/u)
  assert.doesNotMatch(navigator, /data-chat-virtual-section-anchor/u)
  assert.doesNotMatch(navigator, /virtualAnchorNodes/u)
})

test('virtual section navigation keeps smooth offset scrolling', () => {
  const transcript = readFileSync(ChatTranscriptSourcePath, 'utf8')
  const sectionStart = transcript.indexOf('const scrollToSection = useCallback')
  const sectionEnd = transcript.indexOf('const scrollToEdge = useCallback', sectionStart)
  const sectionNavigationSource = transcript.slice(sectionStart, sectionEnd)

  assert.ok(sectionStart >= 0)
  assert.ok(sectionEnd > sectionStart)
  assert.match(sectionNavigationSource, /VirtualSectionSmoothScrollMaxDistancePx/u)
  assert.match(sectionNavigationSource, /const sectionScrollBehavior/u)
  assert.match(sectionNavigationSource, /sectionScrollDistance <= VirtualSectionSmoothScrollMaxDistancePx/u)
  assert.match(sectionNavigationSource, /\?\s*'smooth'\s*:\s*'auto'/u)
  assert.match(sectionNavigationSource, /scrollToVirtualSectionTarget\(targetMetric,\s*sectionScrollBehavior\)/u)
  assert.doesNotMatch(sectionNavigationSource, /scrollToIndex/u)
})

test('virtual section navigation avoids post-scroll reconciliation that can shift target position', () => {
  const transcript = readFileSync(ChatTranscriptSourcePath, 'utf8')
  const sectionStart = transcript.indexOf('const scrollToSection = useCallback')
  const sectionEnd = transcript.indexOf('const scrollToEdge = useCallback', sectionStart)
  const sectionNavigationSource = transcript.slice(sectionStart, sectionEnd)

  assert.ok(sectionStart >= 0)
  assert.ok(sectionEnd > sectionStart)
  assert.match(transcript, /messageId:\s*message\.id/u)
  assert.match(
    transcript,
    /const messageIndex = messageIndexById\.get\(targetMetric\.messageId\)/u
  )
  assert.doesNotMatch(transcript, /VirtualSectionScrollReconcilePasses/u)
  assert.doesNotMatch(transcript, /VirtualSectionScrollStableFrames/u)
  assert.doesNotMatch(sectionNavigationSource, /scheduleVirtualSectionTargetReconcile/u)
  assert.doesNotMatch(sectionNavigationSource, /virtualEdgeScrollTimers\.after/u)
  assert.doesNotMatch(sectionNavigationSource, /virtualEdgeScrollTimers\.nextFrame/u)
})

test('virtual transcript reuses a message id index for anchor lookups', () => {
  const transcript = readFileSync(ChatTranscriptSourcePath, 'utf8')

  assert.match(transcript, /messageIndexById\s*=\s*useMemo/u)
  assert.match(transcript, /messageIndexById\.get\(targetMetric\.messageId\)/u)
  assert.match(transcript, /messageIndexById\.get\(anchor\.messageId\)/u)
  assert.doesNotMatch(transcript, /messages\.findIndex\(\(message\) => message\.id ===/u)
})

test('virtual bottom edge navigation keeps smooth scroll before delayed reconciliation', () => {
  const transcript = readFileSync(ChatTranscriptSourcePath, 'utf8')
  const edgeStart = transcript.indexOf('const scrollToEdge = useCallback')
  const edgeEnd = transcript.indexOf('useEffect(() => {', edgeStart)
  const edgeNavigationSource = transcript.slice(edgeStart, edgeEnd)
  const smoothBottomIndex = edgeNavigationSource.indexOf(
    'messageVirtualizer.scrollToOffset(\n        Math.max(0, messageVirtualizer.getTotalSize() - container.clientHeight)'
  )
  const delayedReconcileIndex = edgeNavigationSource.indexOf(
    'virtualEdgeScrollTimers.after(\n        VirtualBottomScrollReconcileDelayMs'
  )
  const reconcileBottomIndex = edgeNavigationSource.indexOf(
    'scrollToVirtualBottom(VirtualEdgeScrollReconcilePasses)'
  )

  assert.ok(edgeStart >= 0)
  assert.ok(edgeEnd > edgeStart)
  assert.ok(smoothBottomIndex >= 0)
  assert.ok(delayedReconcileIndex > smoothBottomIndex)
  assert.ok(reconcileBottomIndex > delayedReconcileIndex)
  assert.match(edgeNavigationSource, /VirtualBottomScrollReconcileDelayMs/u)
  assert.match(
    edgeNavigationSource,
    /messageVirtualizer\.scrollToOffset\(\s*Math\.max\(0,\s*messageVirtualizer\.getTotalSize\(\)\s*-\s*container\.clientHeight\)[\s\S]{0,120}behavior:\s*'smooth'/u
  )
  assert.match(
    edgeNavigationSource,
    /virtualEdgeScrollTimers\.after\(\s*VirtualBottomScrollReconcileDelayMs/u
  )
  assert.match(edgeNavigationSource, /messageVirtualizer\.scrollToEnd\(\{\s*behavior:\s*'auto'\s*\}\)/u)
})

test('virtual older-message loading waits for scroll idle while wheel scrolling', () => {
  const transcript = readFileSync(ChatTranscriptSourcePath, 'utf8')

  assert.match(transcript, /VirtualDataPreloadPx\s*=\s*24000/u)
  assert.match(transcript, /VirtualDataImmediateLoadPx\s*=\s*2400/u)
  assert.match(transcript, /VirtualOlderLoadIdleDelayMs\s*=\s*180/u)
  assert.match(transcript, /virtualOlderLoadTimerRef/u)
  assert.match(transcript, /messageVirtualizer\.isScrolling/u)
  assert.match(transcript, /virtualOlderLoadTimers\.after/u)
  assert.match(transcript, /virtualOlderLoadTimerRef\.current\?\.cancel\(\)/u)
})

test('older-message prepend state updates run in a transition', () => {
  const paging = readFileSync(ChatMessagePagingSourcePath, 'utf8')

  assert.match(paging, /startTransition/u)
  assert.match(paging, /startTransition\(\(\)\s*=>\s*\{/u)
  assert.match(paging, /messages:\s*\[\.\.\.olderMessages,\s*\.\.\.prev\.messages\]/u)
})

test('chat transcript model derives message indexes with a shared pass', () => {
  const transcriptModel = readFileSync(ChatTranscriptModelSourcePath, 'utf8')

  assert.match(transcriptModel, /buildChatTranscriptDerivedIndexes/u)
  assert.doesNotMatch(transcriptModel, /findLatestAssistantConversationMessage/u)
  assert.doesNotMatch(transcriptModel, /const assistantQuestionMap = useMemo/u)
  assert.doesNotMatch(transcriptModel, /const guidedInputMessageIds = useMemo/u)
  assert.doesNotMatch(transcriptModel, /const activeAwaitingInputMessageId = useMemo/u)
})

test('virtual prepend preserves the visible message anchor', () => {
  const transcript = readFileSync(ChatTranscriptSourcePath, 'utf8')

  assert.match(transcript, /virtualPrependAnchorRef/u)
  assert.match(transcript, /previousVirtualFirstMessageIdRef/u)
  assert.match(transcript, /captureVirtualPrependAnchor/u)
  assert.match(transcript, /offsetFromViewportTop:\s*virtualItem\.start\s*-\s*container\.scrollTop/u)
  assert.match(transcript, /messageVirtualizer\.getOffsetForIndex\(virtualIndex,\s*'start'\)/u)
  assert.match(transcript, /top:\s*nextScrollTop,\s*behavior:\s*'auto'/u)
  assert.match(transcript, /Math\.abs\(container\.scrollTop\s*-\s*nextScrollTop\)\s*>\s*1/u)
})

test('virtual transcript lets the virtualizer own measurement-driven DOM positioning', () => {
  const transcript = readFileSync(ChatTranscriptSourcePath, 'utf8')

  assert.match(transcript, /directDomUpdates:\s*true/u)
  assert.match(transcript, /directDomUpdatesMode:\s*'position'/u)
  assert.match(transcript, /setVirtualContainerRef/u)
  assert.match(transcript, /messageVirtualizer\.containerRef\(node\)/u)
  assert.doesNotMatch(transcript, /height:\s*messageVirtualizer\.getTotalSize\(\)/u)
  assert.doesNotMatch(transcript, /transform:\s*`translateY/u)
})

test('virtual transcript compensates measured size changes above the viewport while scrolling upward', () => {
  const transcript = readFileSync(ChatTranscriptSourcePath, 'utf8')

  assert.match(transcript, /shouldAdjustScrollPositionOnItemSizeChange/u)
  assert.match(
    transcript,
    /shouldAdjustChatVirtualScrollForMeasuredItemResize\(\s*item,\s*messageVirtualizer\.scrollOffset\s*\?\?\s*scrollContainerRef\?\.current\?\.scrollTop\s*\?\?\s*0\s*\)/u
  )
  assert.match(transcript, /currentScrollOffset:\s*number/u)
  assert.match(transcript, /item\.start\s*<\s*currentScrollOffset/u)
})

test('virtual transcript preserves the viewport anchor when expanding folded content', () => {
  const transcript = readFileSync(ChatTranscriptSourcePath, 'utf8')

  assert.match(transcript, /VirtualScrollAnchorToggleSelector\s*=\s*'\[aria-expanded\]'/u)
  assert.match(transcript, /virtualUserLayoutAnchorRef/u)
  assert.match(transcript, /restoreVirtualLayoutAnchor/u)
  assert.match(transcript, /holdVirtualUserLayoutAnchor/u)
  assert.match(transcript, /isVirtualScrollAnchorToggleTarget\(event\.target\)/u)
  assert.match(transcript, /onPointerDownCapture=\{handleVirtualTranscriptDisclosureToggleCapture\}/u)
  assert.match(transcript, /onKeyDownCapture=\{handleVirtualTranscriptDisclosureToggleKeyDown\}/u)
  assert.match(transcript, /if\s*\(virtualUserLayoutAnchorRef\.current\)\s*\{[\s\S]{0,120}scheduleVirtualUserLayoutAnchorRestore\(\)[\s\S]{0,80}return false/u)
  assert.match(transcript, /return shouldAdjustChatVirtualScrollForMeasuredItemResize/u)
  assert.match(transcript, /virtualLayoutAnchorTimers\.nextFrame/u)
  assert.match(transcript, /top:\s*nextScrollTop,\s*behavior:\s*'auto'/u)
})

test('virtual transcript keeps the older loader slot stable after history loading starts', () => {
  const transcript = readFileSync(ChatTranscriptSourcePath, 'utf8')

  assert.match(transcript, /hasVirtualTopLoaderSlotRef/u)
  assert.match(transcript, /if\s*\(canLoadOlderMessages\)\s*hasVirtualTopLoaderSlotRef\.current\s*=\s*true/u)
  assert.match(
    transcript,
    /shouldRenderVirtualTopLoader\s*=\s*shouldVirtualize\s*&&\s*hasVirtualTopLoaderSlotRef\.current/u
  )
  assert.doesNotMatch(
    transcript,
    /shouldRenderVirtualTopLoader\s*=\s*shouldVirtualize\s*&&\s*canLoadOlderMessages/u
  )
})

test('renderer scroll behavior utility stays browser-safe', () => {
  const source = readFileSync(ScrollBehaviorUtilsSourcePath, 'utf8')

  assert.doesNotMatch(source, /from\s+['"]@velaros\/core['"]/u)
  assert.doesNotMatch(source, /node:fs/u)
})
