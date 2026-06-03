/**
 * 开发工作台主界面拼装：顶部栏 portal、ChatWindow、侧栏、流式卡与背景控制台浮层。
 */
import { type ReactElement, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { TerminalWindowIcon, WarningCircleIcon } from '@phosphor-icons/react'
import { StyleUtils } from '@utils/style/style.utils'

import { IconButton, Inline, Paragraph } from '@velaros/ui-foundation'

import { useTimerScope } from '@hooks/generic'
import {
  ChatBrowserWindowSurface,
  ChatDebugPaneSurface,
  ChatSessionPaneSurface,
} from '@/features/chat'
import { BackgroundConsoleOverlay } from '@/features/devWorkbench/components/BackgroundConsoleOverlay'
import { ComposerClosedLoopToolbar } from '@/features/devWorkbench/components/ComposerClosedLoopToolbar'
import { RunVerificationSidePane } from '@/features/devWorkbench/components/RunVerificationSidePane'
import { TopBarPortalContent } from '@/features/devWorkbench/components/TopBarPortalContent'
import { useDevWorkbenchPageContext } from '@/features/devWorkbench/DevWorkbenchPageModelContext'

import chatWindowLayoutStyles from '@/styles/components/chat/ChatWindow.module.css'
import styles from '@/styles/features/devWorkbench/DevWorkbenchPage.module.css'

const cx = StyleUtils.bindCx(styles)

export function DevWorkbenchPagePresentation(): ReactElement {
  const {
    backgroundConsole,
    browser,
    chat,
    chrome,
    composer: composerModel,
    runControls,
    runLedger,
    target,
  } = useDevWorkbenchPageContext()
  const { debugOpen, mergeDevWorkbench, onDebugOpenChange, t, topBarControlsHost } = chrome
  const {
    activeRun,
    events,
    latestVerificationFailed,
    latestVerificationLabel,
    open: runLedgerOpen,
    toggle: toggleRunLedger,
  } = runLedger
  const {
    devControlBusy,
    handleSendDevWorkbenchMessage,
    handleStopDevWorkbenchRun,
    isStreaming,
  } = runControls
  const workspaceLock = target.workspaceLock
  const composerControl = composerModel.control
  const composerInput = composerControl.input.input
  const composerFiles = composerControl.input.attachments.files
  const { isAwaitingInteraction } = composerModel
  const currentSession = chat.currentSession
  const restoreContextView = chat.restoreContextView
  const turnContexts = chat.turnContexts
  const {
    drag: backgroundConsoleDrag,
    items: backgroundConsoleItems,
    open: backgroundConsoleOpen,
  } = backgroundConsole
  const timers = useTimerScope('DevWorkbenchPagePresentation')
  const [closedLoopActionPending, setClosedLoopActionPending] =
    useState<Nullable<'send' | 'stop'>>(null)
  const closedLoopActionIsSending = closedLoopActionPending === 'send'
  const closedLoopActionStopPending = closedLoopActionPending === 'stop'

  const canRunDevWorkbenchAction =
    !devControlBusy &&
    !closedLoopActionIsSending &&
    !closedLoopActionStopPending &&
    !isAwaitingInteraction &&
    (!composerInput.value.trim().isBlank || !composerFiles.isEmpty)
  const composerDevSubmitControl = (
    <ComposerClosedLoopToolbar
      closedLoopActionLabel={isStreaming ? t('chat.stopStreaming') : t('chat.sendMessage')}
      closedLoopActionIsSending={closedLoopActionIsSending}
      closedLoopActionCanStop={isStreaming}
      closedLoopActionStopPending={closedLoopActionStopPending}
      canRunClosedLoopAction={canRunDevWorkbenchAction}
      onClosedLoopPrimaryClick={async () => {
        if (closedLoopActionPending) {
          return
        }

        if (isStreaming) {
          setClosedLoopActionPending('stop')
          timers.after(
            1200,
            () => {
              setClosedLoopActionPending((pending) => (pending === 'stop' ? null : pending))
            },
            { label: 'devWorkbench.stopPendingFallback' }
          )
          try {
            await handleStopDevWorkbenchRun()
          } catch (error) {
            setClosedLoopActionPending(null)
            throw error
          }
          return
        }

        setClosedLoopActionPending('send')
        try {
          await handleSendDevWorkbenchMessage()
        } finally {
          setClosedLoopActionPending((pending) => (pending === 'send' ? null : pending))
        }
      }}
    />
  )
  const composerDevControls = (
    <Inline className={styles.composerDevControls} gap="xs">
      <IconButton
        variant="outline"
        size="icon-sm"
        label={t('devWorkbench.backgroundConsoleTitle')}
        aria-pressed={backgroundConsoleOpen}
        className="shadow-none"
        onClick={() => {
          mergeDevWorkbench((prev) => ({
            backgroundConsoleOpen: !prev.backgroundConsoleOpen,
          }))
        }}
      >
        <TerminalWindowIcon size={14} />
      </IconButton>
    </Inline>
  )
  const topBarPortalContent = (
    <TopBarPortalContent
      worktreeGit={null}
      runLedgerOpen={runLedgerOpen}
      runLedgerEventCount={events.length}
      onToggleRunLedger={toggleRunLedger}
    />
  )

  const devComposerControl = {
    ...composerControl,
    input: {
      ...composerControl.input,
      input: {
        ...composerControl.input.input,
        disabled:
          composerControl.input.input.disabled ||
          closedLoopActionIsSending ||
          closedLoopActionStopPending,
      },
      chrome: {
        ...composerControl.input.chrome,
        submitSlot: composerDevSubmitControl,
      },
    },
    rightSlot: (
      <>
        {composerControl.rightSlot}
        {composerDevControls}
      </>
    ),
  }

  useEffect(() => {
    if (!isStreaming && closedLoopActionPending === 'stop') {
      setClosedLoopActionPending(null)
    }
  }, [closedLoopActionPending, isStreaming])

  const runLedgerPane = optionalWhen(runLedgerOpen, ((
    <RunVerificationSidePane
      activeRun={activeRun}
      events={events}
      latestVerificationLabel={latestVerificationLabel}
      latestVerificationFailed={latestVerificationFailed}
      onRequestClose={() => {
        mergeDevWorkbench({ runLedgerOpen: false })
      }}
    />
  )))

  const devWorkbenchDebugSidePane = optionalWhenLazy(debugOpen, () => (
    <ChatDebugPaneSurface
      sessionId={currentSession.id}
      open={debugOpen}
      onOpenChange={onDebugOpenChange}
      turnContexts={turnContexts}
      lastContextUsageEstimate={currentSession.runtime.lastContextUsageEstimate}
      contextView={currentSession.contextView}
      contextViews={currentSession.contextViewStore.views}
      onRestoreContextView={restoreContextView}
    />
  ))
  const devWorkbenchSidePaneClassName = cx(
    chatWindowLayoutStyles.debugSidePaneSlot,
    'devExecutionSidePane'
  )

  const devChatPane = (
    <ChatSessionPaneSurface
      browserScreenshotDisplayMode="model-debug"
      capabilities={{ composer: composerModel, execution: chat }}
      composerControl={devComposerControl}
      composerDensity={browser.chrome.browserChatPopoutOpen ? 'compact' : 'default'}
      conversation={chat.conversation.conversationState}
      conversationRefreshKey={chat.conversationVersion}
      isLanding={chat.conversation.isLanding}
      scrollRef={chat.conversation.scrollRef}
      sessionId={currentSession.id}
      workspaceVersion={currentSession.workspaceVersion}
      variant={browser.workspace.isBrowserLayoutActive ? 'side' : 'default'}
      onOpenBrowserLink={browser.workspace.openBrowserLink}
    />
  )
  const backgroundConsoleOverlay = backgroundConsoleOpen ? (
    <BackgroundConsoleOverlay
      dragRef={backgroundConsoleDrag.elementRef}
      dragStyle={backgroundConsoleDrag.style}
      headerDragProps={backgroundConsoleDrag.handleProps}
      overlayAriaLabel={t('devWorkbench.backgroundConsoleTitle')}
      titleText={t('devWorkbench.backgroundConsoleTitle')}
      closeAriaLabel={t('devWorkbench.hideBackgroundConsole')}
      emptyText={t('devWorkbench.backgroundConsoleEmpty')}
      items={backgroundConsoleItems}
      onRequestClose={() => {
        mergeDevWorkbench({ backgroundConsoleOpen: false })
      }}
    />
  ) : null
  const chatOverlay = <>{backgroundConsoleOverlay}</>

  return (
    <div className={styles.root}>
      {topBarControlsHost ? createPortal(topBarPortalContent, topBarControlsHost) : null}
      <ChatBrowserWindowSurface
        browserSurface={browser.workspace}
        chatPane={<div className={styles.devChatShell}>{devChatPane}</div>}
        chromeState={browser.chrome}
        debugPane={devWorkbenchDebugSidePane}
        isWorkspaceMutating={browser.isWorkspaceMutating}
        overlay={chatOverlay}
        sidePaneOverride={runLedgerPane}
        sidePaneOverrideClassName={devWorkbenchSidePaneClassName}
      />
      {workspaceLock.error && (
        <div className={cx('floatingNotice', 'noticeWarning')}>
          <WarningCircleIcon size={16} />
          <Paragraph spacing="none">{workspaceLock.error}</Paragraph>
        </div>
      )}
    </div>
  )
}
