import { ProblemFeedbackSkillBinding } from './main/skills/ProblemFeedback.skill'
import { FeedbackTools } from './main/tools/SubmitFeedback.tool'
import { FeedbackModId, FeedbackModVersion, ProblemFeedbackSkillId } from './identity'

export { FeedbackModId, FeedbackModVersion, ProblemFeedbackSkillId } from './identity'

const FeedbackCapabilityScopes = ['system', 'project', 'browser'] as const
const FeedbackPermissions = ['network'] as const

const FeedbackAgentModManifest = Object.freeze({
  id: FeedbackModId,
  version: FeedbackModVersion,
  publisher: 'VelarOS',
  displayName: '问题反馈',
  description: '收集、脱敏并向 VelarOS 官方服务器提交问题描述与诊断证据包。',
  manifestSchemaVersion: 1,
  engines: { velaros: '*', agent: '*' },
  trust: 'bundled-official',
  permissions: FeedbackPermissions,
  requiredAxes: ['tools', 'skills'],
  contributes: {
    tools: Object.keys(FeedbackTools).map((name) => ({
      name,
      categoryId: 'interaction',
      availableInSpaces: FeedbackCapabilityScopes,
    })),
    skills: [
      {
        id: ProblemFeedbackSkillId,
        name: '问题反馈',
        description: '收集 VelarOS 产品问题与本机脱敏诊断证据，并在确认后上传。',
        skillKind: 'capability',
        spaces: FeedbackCapabilityScopes,
        priority: 80,
      },
    ],
  },
})

export function createFeedbackBundledModDefinition() {
  return Object.freeze({
    id: FeedbackModId,
    specifier: `bundled:${FeedbackModId}`,
    defaultEnabled: true as const,
    permissions: FeedbackPermissions,
    manifest: FeedbackAgentModManifest,
    bindings: Object.freeze({
      tools: FeedbackTools,
      skills: Object.freeze({ [ProblemFeedbackSkillId]: ProblemFeedbackSkillBinding }),
    }),
  })
}

export { FeedbackAgentModManifest, FeedbackPermissions }
