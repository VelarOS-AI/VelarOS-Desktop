import { Badge } from '@velaros/ui/primitives/display/Badge'
import { Inline } from '@velaros/ui/primitives/layout/Inline'
import { Stack } from '@velaros/ui/primitives/layout/Stack'
import { type ReactElement, useState } from 'react'

import type { ChatMessage } from '@velaros/core/types'
import {
  BrowserLinkedChatPane,
  ChatConversationSkeleton,
  ChatInput,
  ChatNoticeCard,
  MessageBubble,
} from '@components/chat'
import { ChatAwaitingInputCard } from '@components/chat/conversation/cards/ChatAwaitingInputCard'
import { ChatConfirmationCard } from '@components/chat/conversation/cards/ChatConfirmationCard'
import type { ChatMessageRunMarker } from '@hooks/chat'
import { createRuntimeState } from '@hooks/chat/state/session/chatSessionFactories'
import { GlobalMessageProvider } from '@/contexts/GlobalMessageContext'
import type { I18nContextValue } from '@/i18n'
import { useI18n } from '@/i18n'

type Translate = I18nContextValue['t']

const FixtureTimestamp = new Date('2026-05-07T10:30:00+08:00').getTime()

const emptyRuntime = createRuntimeState()

const completedMarker: ChatMessageRunMarker = {
  messageId: 'library-assistant-completed',
  status: 'completed',
  detail: null,
  turnCount: 1,
  turnKind: 'turn',
  timestamp: FixtureTimestamp + 74_000,
}

function buildUserMessage(t: Translate): ChatMessage {
  return {
    id: 'library-user-refactor-request',
    role: 'user',
    timestamp: FixtureTimestamp,
    attachments: [
      {
        id: 'frontend-plan',
        kind: 'file',
        name: 'frontend-refactor-plan.md',
        mediaType: 'text/markdown',
        size: 18432,
      },
    ],
    blocks: [
      {
        type: 'text',
        text: t('componentLibrary.chatExample.userRefactorBody'),
      },
    ],
  }
}

function buildCompletedAssistantMessage(t: Translate): ChatMessage {
  return {
    id: 'library-assistant-completed',
    role: 'assistant',
    timestamp: FixtureTimestamp + 72_000,
    blocks: [
      {
        type: 'tool-call',
        toolCallId: 'tool-typecheck-web',
        toolName: 'run_command',
        args: {
          command: 'bun run scripts:run typecheck:web',
        },
        result: {
          exitCode: 0,
          stdout: 'tsc --noEmit -p tsconfig.web.json --composite false',
        },
      },
      {
        type: 'text',
        text: t('componentLibrary.chatExample.assistantCompletedBody'),
      },
    ],
  }
}

function buildStreamingAssistantMessage(t: Translate): ChatMessage {
  return {
    id: 'library-assistant-streaming',
    role: 'assistant',
    timestamp: FixtureTimestamp + 98_000,
    blocks: [
      {
        type: 'thinking',
        text: t('componentLibrary.chatExample.thinkingGateBody'),
      },
      {
        type: 'tool-call',
        toolCallId: 'tool-architecture-running',
        toolName: 'run_command',
        args: {
          command: 'bun run scripts:run check:architecture',
        },
        isRunning: true,
      },
      {
        type: 'text',
        text: t('componentLibrary.chatExample.assistantStreamBody'),
      },
    ],
  }
}

export function ChatConversationMessageStatesExample(): ReactElement {
  const { t } = useI18n()
  const userMessage = buildUserMessage(t)
  const completedAssistantMessage = buildCompletedAssistantMessage(t)
  const streamingAssistantMessage = buildStreamingAssistantMessage(t)

  return (
    <div data-library-chat-sample>
      <div data-library-chat-toolbar>
        <Inline gap="sm" wrap="wrap">
          <Badge variant="secondary">{t('componentLibrary.chatExample.badgeConversation')}</Badge>
          <Badge variant="outline">{t('componentLibrary.chatExample.badgeFixtureOnly')}</Badge>
        </Inline>
      </div>
      <div data-library-chat-frame>
        <MessageBubble message={userMessage} sessionId="component-library-session" />
        <MessageBubble
          message={completedAssistantMessage}
          sessionId="component-library-session"
          runMarker={completedMarker}
          billingModel={{
            provider: 'openai',
            model: 'gpt-5.4',
          }}
          runtimeCostContexts={[]}
        />
        <MessageBubble
          message={streamingAssistantMessage}
          sessionId="component-library-session"
          isStreaming
          inlineNotice={{
            tone: 'running',
            text: t('componentLibrary.chatExample.noticeRunningArch'),
          }}
        />
      </div>
    </div>
  )
}

export function ChatInputExample(): ReactElement {
  const [value, setValue] = useState('')
  const { t } = useI18n()

  return (
    <GlobalMessageProvider>
      <div data-library-chat-composer>
        <ChatInput
          control={{
            input: {
              value,
              placeholder: t('componentLibrary.chatExample.chatInputPlaceholder'),
              onValueChange: setValue,
              onSend: () => undefined,
            },
            attachments: {
              files: [],
              onFilesChange: () => undefined,
            },
            features: {
              promptFeatures: [],
              availableSkills: [
                {
                  id: 'browser',
                  label: t('componentLibrary.chatExample.skillBrowserLabel'),
                  description: t('componentLibrary.chatExample.skillBrowserDescription'),
                },
              ],
              manualTestPrompts: [
                {
                  id: 'workspace-list',
                  title: t('componentLibrary.chatExample.manualWorkspaceListTitle'),
                  description: t('componentLibrary.chatExample.manualWorkspaceListDescription'),
                  prompt: t('componentLibrary.chatExample.manualWorkspaceListPrompt'),
                },
              ],
              onPromptFeaturesChange: () => undefined,
              onSelectedSkillIdsChange: () => undefined,
            },
            streaming: {
              onStop: () => undefined,
            },
          }}
        />
      </div>
    </GlobalMessageProvider>
  )
}

export function ChatConversationRuntimeStatesExample(): ReactElement {
  const { t } = useI18n()

  return (
    <Stack gap="sm">
      <div data-library-chat-notice>
        <ChatNoticeCard
          runtime={{
            ...emptyRuntime,
            status: 'awaiting-input',
            awaitingInputExecutionId: 'execution-awaiting-input',
            awaitingInputQuestion: t('componentLibrary.chatExample.awaitingInputQuestion'),
          }}
        />
      </div>
      <div data-library-chat-notice>
        <ChatNoticeCard
          runtime={{
            ...emptyRuntime,
            status: 'failed',
            lastError: t('componentLibrary.chatExample.lastErrorValidation'),
          }}
        />
      </div>
    </Stack>
  )
}

export function ChatInteractionCardsExample(): ReactElement {
  const { t } = useI18n()

  return (
    <Stack gap="sm">
      <ChatAwaitingInputCard
        question={t('componentLibrary.chatExample.awaitingGenEntriesQuestion')}
        onSubmit={() => undefined}
      />
      <ChatConfirmationCard
        message={t('componentLibrary.chatExample.confirmationCardMessage')}
        onApprove={() => undefined}
        onReject={() => undefined}
      />
    </Stack>
  )
}

export function ChatConversationSkeletonExample(): ReactElement {
  return (
    <div data-library-chat-skeleton>
      <ChatConversationSkeleton variant="side" />
    </div>
  )
}

export function BrowserLinkedChatPaneExample(): ReactElement {
  return (
    <div data-library-browser-chat-sample>
      <BrowserLinkedChatPane
        isVisible
        onOpenPopout={() => undefined}
        chatPane={
          <div data-library-browser-chat-body>
            <ChatConversationSkeleton variant="side" />
          </div>
        }
      />
    </div>
  )
}
