import { useState, type ReactElement } from 'react'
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
import { GlobalMessageProvider } from '@/contexts/GlobalMessageContext'
import type { ChatMessageRunMarker, ChatRuntimeState } from '@hooks/chat'
import { Badge, Inline, Stack } from '@velaros/ui-foundation'
import { useI18n } from '@/i18n'
import type { ComponentLibraryEntry } from '@/features/componentLibrary/models/componentLibraryTypes'

const FixtureTimestamp = new Date('2026-05-07T10:30:00+08:00').getTime()

const emptyRuntime: ChatRuntimeState = {
  status: 'idle',
  teamPhase: null,
  activeTurn: null,
  completedTurns: 0,
  isContextCompacting: false,
  lastContextCompactionAt: null,
  lastContextUsageEstimate: null,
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

const userMessage: ChatMessage = {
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
      text: '继续前端重构，把消息展示拆得更清楚，也放进组件库示例里。',
    },
  ],
}

const completedAssistantMessage: ChatMessage = {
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
      text: '完成：消息气泡现在由角色 surface、segment 渲染、footer 和 action view model 分别负责。',
    },
  ],
}

const streamingAssistantMessage: ChatMessage = {
  id: 'library-assistant-streaming',
  role: 'assistant',
  timestamp: FixtureTimestamp + 98_000,
  blocks: [
    {
      type: 'thinking',
      text: '先确认组件库入口和 fixture 规则，再只接入不会触发真实 IPC 的状态。',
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
      text: '正在把 Chat conversation 的关键状态显性化到组件库。',
    },
  ],
}

const completedMarker: ChatMessageRunMarker = {
  messageId: completedAssistantMessage.id,
  status: 'completed',
  detail: null,
  turnCount: 1,
  turnKind: 'turn',
  timestamp: FixtureTimestamp + 74_000,
}

function useIsChinese(): boolean {
  return useI18n().locale === 'zh-CN'
}

function ChatConversationMessageStatesExample(): ReactElement {
  const isZh = useIsChinese()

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

function ChatInputExample(): ReactElement {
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
                  prompt: '请列出当前会话工作区。',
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

function ChatConversationRuntimeStatesExample(): ReactElement {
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

function ChatInteractionCardsExample(): ReactElement {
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

function ChatConversationSkeletonExample(): ReactElement {
  return (
    <div data-library-chat-skeleton>
      <ChatConversationSkeleton variant="side" />
    </div>
  )
}

function BrowserLinkedChatPaneExample(): ReactElement {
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

export const chatConversationEntries: ComponentLibraryEntry[] = [
  {
    id: 'chat-input',
    name: 'Chat Input',
    layer: 'Feature',
    status: 'ready',
    domain: 'Chat Composer',
    source: '@components/chat',
    origin: 'components/chat/composer/ChatInput',
    exampleMode: 'fixture',
    usage:
      'Use as the shared composer input surface for chat, dev console and target chat panes.',
    avoid:
      'Do not build feature-local composer controls; pass slots and prompt options into ChatInput.',
    examples: [
      {
        id: 'chat-input-fixture',
        label: 'Fixture: composer input',
        node: <ChatInputExample />,
      },
    ],
  },
  {
    id: 'chat-message-bubble',
    name: 'Chat Message Bubble',
    layer: 'Feature',
    status: 'ready',
    domain: 'Chat Conversation',
    source: '@components/chat/conversation/bubbles/MessageBubble',
    origin: 'components/chat/conversation',
    exampleMode: 'fixture',
    usage:
      'Use as the visible contract for user and assistant message states: attachments, tool activity, streaming and inline status.',
    avoid:
      'Do not attach real open/reveal paths or installation actions in component-library fixtures.',
    examples: [
      {
        id: 'chat-message-bubble-states',
        label: 'Fixture: user, completed assistant and streaming assistant',
        node: <ChatConversationMessageStatesExample />,
      },
    ],
  },
  {
    id: 'chat-runtime-states',
    name: 'Chat Runtime States / Interaction Cards',
    layer: 'Feature',
    status: 'ready',
    domain: 'Chat Conversation',
    source: '@components/chat/conversation',
    origin: 'components/chat/conversation',
    exampleMode: 'fixture',
    usage: 'Use to review runtime notices and loading states shown around the conversation stream.',
    avoid: 'Do not wire component-library examples to live runtime callbacks or active sessions.',
    examples: [
      {
        id: 'chat-runtime-notices',
        label: 'Fixture: awaiting input and failure notices',
        node: <ChatConversationRuntimeStatesExample />,
      },
      {
        id: 'chat-interaction-cards',
        label: 'Fixture: input and confirmation cards',
        node: <ChatInteractionCardsExample />,
      },
      {
        id: 'chat-runtime-skeleton',
        label: 'Fixture: side-pane loading skeleton',
        node: <ChatConversationSkeletonExample />,
      },
    ],
  },
  {
    id: 'browser-linked-chat-pane',
    name: 'Browser Linked Chat Pane',
    layer: 'Feature',
    status: 'ready',
    domain: 'Chat / Browser',
    source: '@components/chat/browser/panels/BrowserLinkedChatPanels',
    origin: 'components/chat/browser',
    exampleMode: 'fixture',
    usage:
      'Use when browser mode needs a docked chat pane that shares the current conversation surface.',
    avoid:
      'Do not open the popout window from component-library examples; keep browser fixtures in-process.',
    examples: [
      {
        id: 'browser-linked-chat-pane-fixture',
        label: 'Fixture: browser side chat shell',
        node: <BrowserLinkedChatPaneExample />,
      },
    ],
  },
]
