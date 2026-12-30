import {
  prepareSkillProposal,
  renderSkillDraft,
  writeNewSkill,
  type SkillDraft,
} from '@velaros-ai/host-runtime/SkillCapture'
import { indexSkillDocuments } from '../../infrastructure/storage/SkillDocuments'

async function names(root: string, signal: AbortSignal) {
  return (await indexSkillDocuments(root, 'global', signal)).map((d) => d.name)
}

export function prepareSkillCapture(
  options: Omit<Parameters<typeof prepareSkillProposal>[0], 'existing'>
) {
  return prepareSkillProposal({
    ...options,
    existing: (signal) => names(options.root, signal),
  })
}

/** 审批时使用当前权限和技能目录，重新校验结构并生成与预览一致的文档。 */
export async function saveReviewedSkill(
  root: string,
  language: 'zh' | 'en',
  draft: SkillDraft,
  allowed: () => boolean,
  signal: AbortSignal
) {
  const proposal = renderSkillDraft(root, language, draft)
  if (!proposal || !allowed() || (await names(root, signal)).includes(proposal.draft.name))
    return false
  return writeNewSkill(root, proposal.draft.slug, proposal.markdown, allowed, signal)
}
