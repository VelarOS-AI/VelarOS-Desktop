import { type ReactElement,useState } from 'react'

import { Badge, Inline, Stack } from '@velaros/ui-foundation'

import type { ChatMessage } from '@shared/types'
import {
  BrowserLinkedChatPane,
  ChatConversationSkeleton,
  ChatInput,
  ChatNoticeCard,
  MessageBubble,
} from '@components/chat'
import { ChatAwaitingInputCard } from '@components/chat/conversation/cards/ChatAwaitingInputCard'
import { ChatConfirmationCard } from '@components/chat/conversation/cards/ChatConfirmationCard'
import type { ChatMessageRunMarker, ChatRuntimeState } from '@hooks/chat'
import { GlobalMessageProvider } from '@/contexts/GlobalMessageContext'
import { useI18n } from '@/i18n/core/I18nProvider'

const FixtureTimestamp = new Date('2026-05-07T10:30:00+08:00').getTime()

const emptyRuntime: ChatRuntimeState = {
  status: 'idle',
  teamPhase: null,
  activeTurn: null,
  completedTurns: 0,
  isContextCompacting: false,
  contextCompaction: {
    status: 'idle',
    requestedAt: null,
    startedAt: null,
    finishedAt: null,
    error: null,
  },
  lastContextCompactionAt: null,
  lastContextUsageEstimate: null,
  usageTelemetry: [],
  evidenceLedger: [],
  lastError: null,
  connectionRetryAttempt: null,
  connectionRetryMaxAttempts: null,
  connectionRetryMessage: null,
  lastRunStartedAt: null,
  lastRunFinishedAt: null,
  awaitingConfirmationExecutionId: null,
  awaitingConfirmationMessage: null,
  awaitingInputExecutionId: null,
  awaitingInputQuestion: null,
}

const completedMarker: ChatMessageRunMarker = {
  messageId: 'library-assistant-completed',
  status: 'completed',
  detail: null,
  turnCount: 1,
  turnKind: 'turn',
  timestamp: FixtureTimestamp + 74_000,
}

function useIsChinese(): boolean {
  return useI18n().locale === 'zh-CN'
}

function buildUserMessage(isZh: boolean): ChatMessage {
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
        text: isZh
          ? '继续前端重构，把消息展示拆得更清楚，也放进组件库示例里。'
          : 'Continue the frontend refactor, split message rendering more clearly, and add it to the component-library examples.',
      },
    ],
  }
}

function buildCompletedAssistantMessage(isZh: boolean): ChatMessage {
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
          command: 'bun run typecheck:web',
        },
        result: {
          exitCode: 0,
          stdout: 'tsc --noEmit -p tsconfig.web.json --composite false',
        },
      },
      {
        type: 'text',
        text: isZh
          ? '完成：消息气泡现在由角色 surface、segment 渲染、footer 和 action view model 分别负责。'
          : 'Done: message bubbles are now split across role surfaces, segment rendering, footers, and action view models.',
      },
    ],
  }
}

function buildStreamingAssistantMessage(isZh: boolean): ChatMessage {
  return {
    id: 'library-assistant-streaming',
    role: 'assistant',
    timestamp: FixtureTimestamp + 98_000,
    blocks: [
      {
        type: 'thinking',
        text: isZh
          ? '先确认组件库入口和 fixture 规则，再只接入不会触发真实 IPC 的状态。'
          : 'First confirm the component-library entry points and fixture rules, then wire only states that do not trigger real IPC.',
      },
      {
        type: 'tool-call',
        toolCallId: 'tool-architecture-running',
        toolName: 'run_command',
        args: {
          command: 'bun run check:architecture',
        },
        isRunning: true,
      },
      {
        type: 'text',
        text: isZh
          ? '正在把 Chat conversation 的关键状态显性化到组件库。'
          : 'Making the key Chat conversation states visible in the component library.',
      },
    ],
  }
}

export function ChatConversationMessageStatesExample(): ReactElement {
  const isZh = useIsChinese()
  const userMessage = buildUserMessage(isZh)
  const completedAssistantMessage = buildCompletedAssistantMessage(isZh)
  const streamingAssistantMessage = buildStreamingAssistantMessage(isZh)

  return (
    <div data-library-chat-sample>
      <div data-library-chat-toolbar>
        <Inline gap="sm" wrap="wrap">
          <Badge variant="secondary">{isZh ? '对话' : 'Conversation'}</Badge>
          <Badge variant="outline">{isZh ? '仅样例' : 'fixture-only'}</Badge>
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
            text: isZh ? '正在运行架构检查' : 'Running architecture check',
          }}
        />
      </div>
    </div>
  )
}

export function ChatInputExample(): ReactElement {
  const [value, setValue] = useState('')
  const isZh = useIsChinese()

  return (
    <GlobalMessageProvider>
      <div data-library-chat-composer>
        <ChatInput
          control={{
            input: {
              value,
              placeholder: isZh ? '向 VelarOS 提问或描述任务' : 'Ask VelarOS or describe a task',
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
                  label: isZh ? '浏览器' : 'Browser',
                  description: isZh ? '浏览器自动化能力' : 'Browser automation',
                },
              ],
              manualTestPrompts: [
                {
                  id: 'workspace-list',
                  title: isZh ? '工作区列表' : 'Workspace list',
                  description: isZh ? '列出当前工作区' : 'List current workspaces',
                  prompt: isZh
                    ? '请列出当前会话工作区。'
                    : 'Please list the current session workspaces.',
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
  const isZh = useIsChinese()

  return (
    <Stack gap="sm">
      <div data-library-chat-notice>
        <ChatNoticeCard
          runtime={{
            ...emptyRuntime,
            status: 'awaiting-input',
            awaitingInputExecutionId: 'execution-awaiting-input',
            awaitingInputQuestion: isZh
              ? '接下来是否继续处理组件库样例？'
              : 'Should I continue with component-library fixtures next?',
          }}
        />
      </div>
      <div data-library-chat-notice>
        <ChatNoticeCard
          runtime={{
            ...emptyRuntime,
            status: 'failed',
            lastError: isZh ? 'Renderer 样例校验失败' : 'Renderer fixture validation failed',
          }}
        />
      </div>
    </Stack>
  )
}

export function ChatInteractionCardsExample(): ReactElement {
  const isZh = useIsChinese()

  return (
    <Stack gap="sm">
      <ChatAwaitingInputCard
        question={isZh ? '是否继续生成组件库条目？' : 'Continue generating component entries?'}
        onSubmit={() => undefined}
      />
      <ChatConfirmationCard
        message={isZh ? '模型请求确认组件库改动。' : 'Model requests confirmation.'}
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
