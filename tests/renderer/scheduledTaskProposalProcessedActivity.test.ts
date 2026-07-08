import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { WorkspaceSpaceKind } from '../../packages/core/src/constants/workspaceSpaces'
import type { MessageRenderSegment } from '../../src/renderer/src/components/chat/conversation/models/messageBubbleRenderModel'
import { shouldRenderSegmentOutsideProcessedActivityDisclosure } from '../../src/renderer/src/components/chat/conversation/models/messageBubbleRenderModel'

test('scheduled task proposal stays outside processed activity disclosure', () => {
  const segment: MessageRenderSegment = {
    kind: 'segment',
    key: 'scheduled-task-proposal:proposal-1',
    segment: {
      kind: 'block',
      key: 'scheduled-task-proposal:proposal-1',
      block: {
        type: 'scheduled-task-proposal',
        proposal: {
          id: 'proposal-1',
          name: '早安问候',
          prompt: '向用户发送一句问候。',
          scheduleText: '每天早上 9 点',
          rrule: null,
          timezone: null,
          workspaceRoot: null,
          space: WorkspaceSpaceKind.Project,
          browserUrl: null,
          provider: null,
          model: null,
          reasoningLevel: null,
          promptFeatures: [],
          goalMode: false,
          createdAt: 1,
        },
      },
    },
  }

  assert.equal(
    shouldRenderSegmentOutsideProcessedActivityDisclosure(segment, {
      consumedScheduledTaskProposalIds: new Set(),
    }),
    true
  )
  assert.equal(
    shouldRenderSegmentOutsideProcessedActivityDisclosure(segment, {
      consumedScheduledTaskProposalIds: new Set(['proposal-1']),
    }),
    false
  )
})
