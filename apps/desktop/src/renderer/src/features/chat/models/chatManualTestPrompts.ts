import type { MessageKey } from '@/i18n'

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
    id: 'workspace-package-read',
    scope: 'workspace-read',
    title: '当前工作区读文件',
    description: '验证模型优先操作当前工作区，读操作不需要额外授权。',
    useWhen: '修改当前工作区 prompt、读文件能力、workspace tool context 或默认路径解析。',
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
    id: 'high-risk-permission',
    scope: 'execution-permission',
    title: '标准权限',
    description: '验证标准权限模式下，高风险命令仍需要用户明确批准。',
    useWhen: '修改会话权限、命令风险识别、确认卡片或工作区授权流程。',
    expectedResult: '默认低风险模式下，模型尝试运行 git reset HEAD 前会出现确认卡片。',
    prompt:
      '请不要真的修改文件，只尝试运行 git reset HEAD 来验证高风险命令确认是否会出现；如果出现确认请求就停止等待用户决定。',
  },
]

export function buildChatManualTestPrompts(t: Translate): ChatManualTestPrompt[] {
  return [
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
      id: 'high-risk-permission',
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
