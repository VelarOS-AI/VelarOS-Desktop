import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { test } from 'node:test'

import type { ToolConfirmationDecisionOptions } from '@velaros-ai/agent/protocol'

import { scanBundledSkills } from '../../../../../src/main/agent/skills/BundledSkillCatalog'
import { AllToolCollections } from '../../../../../src/main/tools/ToolCollections'
import { feedbackTools } from '../../../../../src/main/tools/collections/builtin/ProblemFeedback.tool'

const ProblemFeedbackSkillId = 'problem-feedback' as const

const Prepared = {
  id: 'prepared-feedback-1',
  messagePreview: '点击创建工作区后一直加载。',
  fileNames: ['issue.md', 'diagnostics/environment.json', 'logs/recent-1.log'],
  packageSizeBytes: 4_096,
  redactionCount: 2,
  excludedFileCount: 0,
  expiresAt: '2099-01-01T00:00:00.000Z',
}

void test('product shell bundles the Agent feedback skill and submission tool', () => {
  const interactionTools = AllToolCollections.find(
    ({ categoryId }) => categoryId === 'interaction'
  )?.tools
  assert.equal(interactionTools?.['feedback:submit']?.name, feedbackTools['feedback:submit'].name)

  const scan = scanBundledSkills(resolve(process.cwd(), 'resources/skills'))
  const skill = scan.records.find(({ id }) => id === ProblemFeedbackSkillId)
  assert.ok(skill)
  assert.deepEqual(skill.spaces, ['system', 'project', 'browser'])
  assert.deepEqual(skill.allowedTools, ['feedback:submit'])
})

void test('feedback submission prepares locally and discards the package when approval is rejected', async () => {
  const tool = feedbackTools['feedback:submit']
  let approvalOptions: ToolConfirmationDecisionOptions | undefined
  let approvalMessage = ''
  let discardedId = ''
  let submitted = false

  const result = (await tool.execute({ message: '点击创建工作区后一直加载。' }, {
    abortSignal: new AbortController().signal,
    feedback: {
      prepare: async () => Prepared,
      submit: async () => {
        submitted = true
        return { id: 'feedback-1' }
      },
      discard: (id: string) => {
        discardedId = id
      },
    },
    approval: {
      awaitConfirmationDecision: async (
        message: string,
        _signal: AbortSignal | undefined,
        options: ToolConfirmationDecisionOptions | undefined
      ) => {
        approvalMessage = message
        approvalOptions = options
        return { approved: false, message: '先不上传', autoApproved: false }
      },
    },
  } as never)) as { submitted: boolean }

  assert.equal(tool.capabilities?.effectKind, 'write')
  assert.deepEqual(approvalOptions, {
    approvalRisk: 'high',
    riskScope: 'feedback-submit:prepared-feedback-1',
    requireManualApproval: true,
    rememberRiskScope: false,
  })
  assert.match(approvalMessage, /敏感信息替换：2 处/u)
  assert.match(approvalMessage, /diagnostics\/environment\.json/u)
  assert.equal(result.submitted, false)
  assert.equal(discardedId, Prepared.id)
  assert.equal(submitted, false)
})

void test('feedback submission uploads only after explicit approval and returns the server id', async () => {
  const tool = feedbackTools['feedback:submit']
  let submittedId = ''
  const result = (await tool.execute({ message: '点击创建工作区后一直加载。' }, {
    abortSignal: new AbortController().signal,
    feedback: {
      prepare: async () => Prepared,
      submit: async (id: string) => {
        submittedId = id
        return { id: 'feedback-server-1' }
      },
      discard: () => undefined,
    },
    approval: {
      awaitConfirmationDecision: async () => ({
        approved: true,
        message: null,
        autoApproved: false,
      }),
    },
  } as never)) as { submitted: boolean; feedbackId: string }

  assert.equal(submittedId, Prepared.id)
  assert.equal(result.submitted, true)
  assert.equal(result.feedbackId, 'feedback-server-1')
})

for (const phase of ['prepare', 'approval', 'approval-error', 'upload-error'] as const) {
  void test(`feedback releases prepared evidence and does not submit after cancellation: ${phase}`, async () => {
    const abort = new AbortController()
    let uploads = 0
    let discards = 0
    await assert.rejects(
      feedbackTools['feedback:submit'].execute({ message: 'problem' }, {
        abortSignal: abort.signal,
        feedback: {
          prepare: async () => {
            if (phase === 'prepare') abort.abort()
            return Prepared
          },
          submit: async () => {
            uploads += 1
            throw new Error('upload failed')
          },
          discard: () => {
            discards += 1
          },
        },
        approval: {
          awaitConfirmationDecision: async () => {
            if (phase === 'approval-error') throw new Error('approval failed')
            if (phase === 'approval') abort.abort()
            return { approved: true, autoApproved: false, message: null }
          },
        },
      } as never)
    )
    assert.equal(uploads, phase === 'upload-error' ? 1 : 0)
    assert.equal(discards, 1)
  })
}
