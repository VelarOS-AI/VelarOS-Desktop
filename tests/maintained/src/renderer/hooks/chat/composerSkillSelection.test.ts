import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import type { SkillSummary } from '@velaros-ai/agent/protocol'

import {
  buildUserSelectableSkillOptions,
  retainSelectableSkillIds,
} from '../../../../../../src/renderer/src/hooks/chat/composer/skillWorkspaceScope'
import {
  preloadChatComposerSkillSelection,
  useChatComposerDraftState,
} from '../../../../../../src/renderer/src/hooks/chat/composer/useChatComposerDraftState'
import { useInstalledSkills } from '../../../../../../src/renderer/src/hooks/chat/useInstalledSkills'

const ProblemFeedbackSkillId = 'problem-feedback' as const

/** 主进程 Skill_List 返回的随包技能摘要；空间与 resources/skills 的 frontmatter 一致。 */
function bundledSkillSummary(
  id: string,
  capabilityScopes: SkillSummary['capabilityScopes']
): SkillSummary {
  return {
    id,
    name: id,
    description: '',
    version: '1.0.0',
    updatedAt: 0,
    sourceKind: 'builtin',
    userVisible: true,
    enabled: true,
    capabilityScopes,
  }
}

const ProblemFeedbackSkill = bundledSkillSummary(ProblemFeedbackSkillId, [
  'system',
  'project',
  'browser',
])

/** 聊天页挂载的首帧（服务端渲染不跑 effect）：此时主进程的技能目录还没到。 */
function renderInstalledSkillsBeforeCatalogArrives(): Nullable<SkillSummary[]> {
  let rendered = false
  let captured: Nullable<SkillSummary[]> = null
  function Capture() {
    captured = useInstalledSkills()
    rendered = true
    return null
  }
  renderToString(createElement(Capture))
  assert.ok(rendered)
  return captured
}

function renderComposerSelectedSkillIds(
  scopeId: string,
  enabledSkillIds: Nullable<readonly string[]>
): string[] {
  let captured: string[] | undefined
  function Capture() {
    captured = useChatComposerDraftState({
      defaultGoalMode: false,
      enabledSkillIds,
      isAwaitingInput: false,
      scopeId,
    }).draft.selectedSkillIds
    return null
  }
  renderToString(createElement(Capture))
  assert.ok(captured)
  return captured
}

void test('the skill catalog is unknown, not empty, until the main process answers', () => {
  const skills = renderInstalledSkillsBeforeCatalogArrives()

  assert.equal(skills, null)
  assert.deepEqual(buildUserSelectableSkillOptions(skills, 'system'), {
    availableSkillOptions: [],
    enabledSkillIds: null,
  })
})

void test('the problem feedback skill preloaded by the profile entry survives the chat page mounting before the skill catalog arrives', () => {
  const sessionId = 'problem-feedback-member'
  // 个人页先建好新的日常工作区，再预置技能，最后才跳到聊天页。
  preloadChatComposerSkillSelection(sessionId, [ProblemFeedbackSkillId])

  const catalogBeforeLoad = buildUserSelectableSkillOptions(
    renderInstalledSkillsBeforeCatalogArrives(),
    'system'
  )
  const mountedSelection = renderComposerSelectedSkillIds(
    sessionId,
    catalogBeforeLoad.enabledSkillIds
  )
  assert.deepEqual(mountedSelection, [ProblemFeedbackSkillId])
  // 挂载后的收敛 effect 就是这一步：目录未知时不能把预置的技能清掉。
  assert.deepEqual(retainSelectableSkillIds(mountedSelection, catalogBeforeLoad.enabledSkillIds), [
    ProblemFeedbackSkillId,
  ])

  // 目录到了：问题反馈技能在日常空间可选，chip 有对应选项，选择原样保留到下一次发送。
  const catalogAfterLoad = buildUserSelectableSkillOptions([ProblemFeedbackSkill], 'system')
  assert.deepEqual(
    catalogAfterLoad.availableSkillOptions.map((option) => option.id),
    [ProblemFeedbackSkillId]
  )
  assert.deepEqual(retainSelectableSkillIds(mountedSelection, catalogAfterLoad.enabledSkillIds), [
    ProblemFeedbackSkillId,
  ])
})

void test('the preloaded skill stays in the feedback conversation only', () => {
  preloadChatComposerSkillSelection('feedback-conversation', [ProblemFeedbackSkillId])

  assert.deepEqual(renderComposerSelectedSkillIds('feedback-conversation', null), [
    ProblemFeedbackSkillId,
  ])
  assert.deepEqual(renderComposerSelectedSkillIds('another-conversation', null), [])
})

void test('a loaded catalog still drops skills that are disabled or outside the workspace', () => {
  const catalog = buildUserSelectableSkillOptions(
    [ProblemFeedbackSkill, bundledSkillSummary('a11y-debugging', ['browser'])],
    'system'
  )

  // a11y-debugging 只属于浏览器空间；停用的技能不会出现在主进程返回的目录里。
  assert.deepEqual(
    retainSelectableSkillIds([ProblemFeedbackSkillId, 'a11y-debugging'], catalog.enabledSkillIds),
    [ProblemFeedbackSkillId]
  )
  assert.deepEqual(retainSelectableSkillIds([ProblemFeedbackSkillId], []), [])
})
