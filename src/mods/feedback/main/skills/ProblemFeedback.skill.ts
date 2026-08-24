import type { AgentSkillDefinition } from '@velaros-ai/agent'

import { ProblemFeedbackSkillId } from '../../identity'

const ProblemFeedbackSkillMarkdown = `# 问题反馈

仅在用户明确要向 VelarOS 官方报告产品问题，或从个人页的“让 Agent 反馈”入口进入时使用。普通项目缺陷、代码审查建议和第三方产品问题不要发到 VelarOS 服务器。

## 收集问题

- 先形成可复现的问题描述：实际表现、预期表现、触发步骤、发生频率和大致时间。
- 缺少会显著影响定位的信息时再向用户追问；能够从当前对话确定的内容不要重复询问。
- 不要索取密码、验证码、Cookie、Token、API Key、私钥、完整聊天记录或无关项目文件。

## 证据包边界

- 调用 \`feedback:submit\` 后，宿主只收集 VelarOS Desktop 的版本/平台诊断、最近的应用主进程日志和问题描述。
- 宿主会在本机过滤常见凭据、邮箱、IP、用户主目录与长 Token，并生成 ZIP 内的脱敏报告。
- 自动收集不包含聊天历史、账号凭据、截图或项目文件；不要用其他工具绕过这条边界另行打包。

## 提交

1. 将完整问题描述传给 \`feedback:submit\`。
2. 工具会先展示脱敏后的描述预览、文件清单、包体积和过滤统计；必须等待用户明确确认。
3. 只有工具返回 \`submitted: true\` 和反馈 id 后，才告知用户已提交。拒绝、过期或网络失败都不得描述为成功。
`

export const ProblemFeedbackSkillBinding = Object.freeze<AgentSkillDefinition>({
  id: ProblemFeedbackSkillId,
  label: '问题反馈',
  description: '收集 VelarOS 产品问题与本机脱敏诊断证据，并在用户确认后上传官方服务器。',
  sourceKind: 'plugin',
  sourceId: ProblemFeedbackSkillId,
  roleIds: [],
  priority: 80,
  userVisible: true,
  enabled: true,
  markdown: ProblemFeedbackSkillMarkdown,
  skillKind: 'capability',
  autoInjectPromptFeatures: [],
  capabilityScopes: ['system', 'project', 'browser'],
})
