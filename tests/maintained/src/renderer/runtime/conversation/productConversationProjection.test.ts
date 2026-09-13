import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { projectProductConversationMessagesForUi } from '../../../../../../src/renderer/src/runtime/conversation/projectProductConversationForUi'
import { projectProductConversationNotice } from '../../../../../../src/renderer/src/runtime/conversation/projectProductConversationNotice'

void describe('Desktop product conversation projection', () => {
  void test('projects the four Desktop-owned product notices', () => {
    assert.deepEqual(
      projectProductConversationNotice('flagged-task', {
        id: 'flag-1',
        title: 'Fix the parser',
        tldr: 'The parser rejects valid input.',
        prompt: 'Fix src/parser.ts and verify its focused tests.',
        files: ['src/parser.ts'],
        workspaceRoot: '/workspace/project',
        space: 'project',
        createdAt: 10,
      }),
      {
        type: 'flagged-task',
        suggestion: {
          id: 'flag-1',
          title: 'Fix the parser',
          tldr: 'The parser rejects valid input.',
          prompt: 'Fix src/parser.ts and verify its focused tests.',
          files: ['src/parser.ts'],
          workspaceRoot: '/workspace/project',
          space: 'project',
          createdAt: 10,
        },
      }
    )

    assert.deepEqual(
      projectProductConversationNotice('scheduled-task-proposal', {
        id: 'schedule-1',
        name: 'Daily check',
        prompt: 'Check the release pipeline.',
        scheduleText: 'every weekday at 09:00',
        workspaceRoot: '/workspace/project',
        space: 'project',
        provider: 'openai',
        model: 'gpt-5',
        reasoningLevel: 'high',
        createdAt: 11,
      }),
      {
        type: 'scheduled-task-proposal',
        proposal: {
          id: 'schedule-1',
          name: 'Daily check',
          prompt: 'Check the release pipeline.',
          scheduleText: 'every weekday at 09:00',
          rrule: undefined,
          timezone: undefined,
          workspaceRoot: '/workspace/project',
          space: 'project',
          browserUrl: undefined,
          provider: 'openai',
          model: 'gpt-5',
          reasoningLevel: 'high',
          createdAt: 11,
        },
      }
    )

    assert.deepEqual(
      projectProductConversationNotice('system-tool-install', {
        id: 'tool-1',
        toolId: 'ripgrep',
        label: 'ripgrep',
        command: 'rg',
        packageName: 'ripgrep',
        reason: 'Required for project search.',
        installCommand: 'brew install ripgrep',
        installAvailable: true,
        detectedAt: 12,
        triggeredBy: { scope: 'project', command: 'rg --files' },
      }),
      {
        type: 'system-tool-install-suggestion',
        suggestion: {
          id: 'tool-1',
          toolId: 'ripgrep',
          label: 'ripgrep',
          command: 'rg',
          packageName: 'ripgrep',
          reason: 'Required for project search.',
          installCommand: 'brew install ripgrep',
          installAvailable: true,
          detectedAt: 12,
          triggeredBy: { scope: 'project', command: 'rg --files' },
          alternatives: undefined,
        },
      }
    )

    assert.deepEqual(
      projectProductConversationNotice('project-auto-approval', {
        id: 'approval-1',
        path: '/workspace/project',
        reason: 'The user opened this project.',
        action: 'mutation',
        message: 'Project mutations are enabled.',
        approvedAt: 13,
      }),
      {
        type: 'project-auto-approval',
        notice: {
          id: 'approval-1',
          path: '/workspace/project',
          reason: 'The user opened this project.',
          action: 'mutation',
          message: 'Project mutations are enabled.',
          approvedAt: 13,
        },
      }
    )
  })

  void test('rejects malformed or non-product notices', () => {
    assert.equal(
      projectProductConversationNotice('scheduled-task-proposal', {
        id: 'schedule-1',
        name: 'Invalid',
        prompt: 'Invalid reasoning level.',
        reasoningLevel: 'extreme',
        createdAt: 1,
      }),
      null
    )
    assert.equal(projectProductConversationNotice('runtime-state', { id: 'state-1' }), null)
  })

  void test('reuses the projection of a message that did not change', () => {
    type ProjectedSource = Parameters<typeof projectProductConversationMessagesForUi>[0][number]
    const question = { id: 'user-1', role: 'user', blocks: [{ type: 'text', text: 'hi' }], timestamp: 1 } as ProjectedSource
    const answer = { id: 'assistant-1', role: 'assistant', blocks: [{ type: 'text', text: 'hel' }], timestamp: 2 } as ProjectedSource
    const [firstQuestion, firstAnswer] = projectProductConversationMessagesForUi([question, answer])

    // 下一个 token：只有回答换了新对象，问题原样不动。
    const nextAnswer = { ...answer, blocks: [{ type: 'text', text: 'hello' }] } as ProjectedSource
    const [secondQuestion, secondAnswer] = projectProductConversationMessagesForUi([question, nextAnswer])

    assert.equal(secondQuestion, firstQuestion, 'the unchanged message keeps its projection, so its bubble can skip rendering')
    assert.notEqual(secondAnswer, firstAnswer)
    assert.deepEqual(secondAnswer?.blocks, [{ type: 'text', text: 'hello' }])
  })
})
