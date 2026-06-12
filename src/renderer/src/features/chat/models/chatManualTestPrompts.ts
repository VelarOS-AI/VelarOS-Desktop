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
    id: 'workspace-list',
    scope: 'workspace',
    title: '工作区列表',
    description: '验证模型能读取当前可见工作区状态。',
    useWhen:
      '修改工作区 prompt、系统工作区隐藏共享空间、active root 展示或 workspace root 工具上下文。',
    expectedResult: '模型会列出当前已加入的项目工作区，并明确指出 active root。',
    prompt: '请列出当前已经加入的项目工作区，并说明当前活动项目工作区是哪一个。',
  },
  {
    id: 'project-session-binding',
    scope: 'workspace-permission',
    title: '项目会话绑定',
    description: '验证项目绑定由会话导航完成，而不是模型在会话内切 root。',
    useWhen: '修改项目工作区绑定、空间切换器、隐藏共享空间注册或 workspace_roots list 流程。',
    expectedResult:
      '模型只列出当前 roots；如果目标项目不是当前 active root，会说明需要切到对应项目会话。',
    prompt: '请用 workspace_roots 查看当前项目 root；如果 /tmp 不是当前 active root，只说明需要切到 /tmp 的项目会话，不要尝试切换。',
  },
  {
    id: 'workspace-readonly-roots',
    scope: 'workspace-switch',
    title: '只读工作区 roots',
    description: '验证 workspace_roots 只读列出 roots，不产生切换建议或授权卡。',
    useWhen:
      '修改 workspace_roots、工作区权限、聊天消息建议卡片或 active root 同步。',
    expectedResult: '模型只返回当前 roots 和 active root，不出现切换建议卡片。',
    prompt:
      '请用 workspace_roots 列出当前 roots 和 active root。不要加入、移除或切换工作区。',
  },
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
