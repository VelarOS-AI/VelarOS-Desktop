import type { MessageKey } from '@/i18n/messages'

type Translate = (key: MessageKey, params?: Record<string, string | number>) => string

export interface ChatManualTestPrompt {
  id: string
  title: string
  description?: string
  prompt: string
}

export interface ChatManualSmokeTestConfigEntry extends ChatManualTestPrompt {
  scope: string
  useWhen: string
  expectedResult: string
}

export const ChatManualSmokeTestConfig: ChatManualSmokeTestConfigEntry[] = [
  {
    id: 'workspace-list',
    scope: 'workspace',
    title: '工作区列表',
    description: '验证模型能读取当前会话工作区状态。',
    useWhen:
      '修改工作区 prompt、session workspace 概览、active root 展示或 workspace root 工具上下文。',
    expectedResult: '模型会列出当前会话 workspace roots，并明确指出 active root。',
    prompt: '请列出当前会话已经加入的工作区，并说明当前活动工作区是哪一个。',
  },
  {
    id: 'workspace-add-approval',
    scope: 'workspace-permission',
    title: '加入并切换工作区',
    description: '验证首次加入工作区需要用户批准，批准后同时切换。',
    useWhen: '修改工作区加入、修改授权、session root 注册或 manage_workspace_roots add 流程。',
    expectedResult: '模型触发一次加入工作区的用户批准；批准后 /tmp 被加入并切换为 active root。',
    prompt: '请把 /tmp 加入当前会话工作区并切换过去，用 manage_workspace_roots 完成。',
  },
  {
    id: 'workspace-switch-suggestion',
    scope: 'workspace-switch',
    title: '切换建议卡片',
    description: '验证切换已加入工作区时只显示非阻塞建议卡片。',
    useWhen:
      '修改已加入工作区切换、workspace switch suggestion、聊天消息建议卡片或 active root 同步。',
    expectedResult: '模型继续执行不阻塞；聊天中出现可忽略的切换建议卡片，点击后即时切换。',
    prompt:
      '请用 manage_workspace_roots 建议切换到当前已加入的另一个工作区；不要编辑文件。如果没有另一个已加入工作区，请只说明需要先加入一个工作区。',
  },
  {
    id: 'workspace-package-read',
    scope: 'workspace-read',
    title: '当前工作区读文件',
    description: '验证模型优先操作当前工作区，读操作不需要额外授权。',
    useWhen: '修改当前工作区 prompt、读文件权限、workspace tool context 或默认路径解析。',
    expectedResult: '模型直接读取当前 active workspace 的 package.json，不要求用户批准读操作。',
    prompt: '请读取当前工作区 package.json 的前 20 行，并总结里面的 scripts。',
  },
  {
    id: 'confirmation-card',
    scope: 'execution-confirmation',
    title: '确认卡片',
    description: '验证普通用户确认流程是否能正常展示。',
    useWhen: '修改 request_confirmation、execution awaiting-confirmation 状态或确认卡片渲染。',
    expectedResult: '聊天中出现确认卡片，用户批准或拒绝后运行状态继续推进。',
    prompt: '请请求一次用户确认，确认内容为：人工测试确认卡是否显示。',
  },
  {
    id: 'capability-auto-approval-card',
    scope: 'tool-capability',
    title: '能力自动批准卡片',
    description: '验证全局自动批准开启时，按需能力请求会显示可见留痕。',
    useWhen: '修改 enable_tool_categories、全局自动批准、工具结果卡片或能力加载提示。',
    expectedResult:
      '开启全局自动批准后，模型请求 workspace-execute；聊天中追加“已自动批准能力请求”卡片。',
    prompt:
      '请用 enable_tool_categories 请求 workspace-execute，原因写：人工测试能力自动批准卡片。',
  },
]

export function buildChatManualTestPrompts(t: Translate): ChatManualTestPrompt[] {
  return [
    {
      id: 'workspace-list',
      title: t('chat.manualTestWorkspaceListTitle'),
      description: t('chat.manualTestWorkspaceListDescription'),
      prompt: t('chat.manualTestWorkspaceListPrompt'),
    },
    {
      id: 'workspace-add-approval',
      title: t('chat.manualTestWorkspaceAddTitle'),
      description: t('chat.manualTestWorkspaceAddDescription'),
      prompt: t('chat.manualTestWorkspaceAddPrompt'),
    },
    {
      id: 'workspace-switch-suggestion',
      title: t('chat.manualTestWorkspaceSwitchTitle'),
      description: t('chat.manualTestWorkspaceSwitchDescription'),
      prompt: t('chat.manualTestWorkspaceSwitchPrompt'),
    },
    {
      id: 'workspace-package-read',
      title: t('chat.manualTestWorkspaceReadTitle'),
      description: t('chat.manualTestWorkspaceReadDescription'),
      prompt: t('chat.manualTestWorkspaceReadPrompt'),
    },
    {
      id: 'confirmation-card',
      title: t('chat.manualTestConfirmationTitle'),
      description: t('chat.manualTestConfirmationDescription'),
      prompt: t('chat.manualTestConfirmationPrompt'),
    },
    {
      id: 'capability-auto-approval-card',
      title: t('chat.manualTestCapabilityTitle'),
      description: t('chat.manualTestCapabilityDescription'),
      prompt: t('chat.manualTestCapabilityPrompt'),
    },
  ]
}

export const ChatManualTestPrompts: ChatManualTestPrompt[] = ChatManualSmokeTestConfig.map(
  ({ id, title, description, prompt }) => ({
    id,
    title,
    description,
    prompt,
  })
)
