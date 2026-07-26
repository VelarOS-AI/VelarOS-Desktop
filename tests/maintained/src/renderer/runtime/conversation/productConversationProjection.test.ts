import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { projectProductConversationNotice } from '../../../../../../apps/desktop/src/renderer/src/runtime/conversation/projectProductConversationNotice'
import {
  getChatFolderSurfaceActiveKey,
  normalizeChatFolderSurfaceScope,
} from '../../../../../../apps/desktop/src/renderer/src/hooks/chat/runtime/models/chatFolderSurfaceScope.pure'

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
        promptFeatures: ['plan'],
        goalMode: true,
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
          promptFeatures: ['plan'],
          goalMode: true,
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
        triggeredBy: { scope: 'workspace', command: 'rg --files' },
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
          triggeredBy: { scope: 'workspace', command: 'rg --files' },
        },
      }
    )

    assert.deepEqual(
      projectProductConversationNotice('workspace-auto-approval', {
        id: 'approval-1',
        path: '/workspace/project',
        reason: 'The user opened this project.',
        action: 'mutation',
        message: 'Project mutations are enabled.',
        approvedAt: 13,
      }),
      {
        type: 'workspace-auto-approval',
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
        prompt: 'Invalid prompt feature.',
        promptFeatures: ['not-a-feature'],
        createdAt: 1,
      }),
      null
    )
    assert.equal(projectProductConversationNotice('runtime-state', { id: 'state-1' }), null)
  })

  void test('keys generic product surfaces by surface and resource identity', () => {
    assert.deepEqual(
      normalizeChatFolderSurfaceScope({
        surface: 'workbench',
        projectRoot: '  /workspace/project  ',
      }),
      {
        surface: 'project',
        resourceId: '/workspace/project',
      }
    )
    assert.equal(
      getChatFolderSurfaceActiveKey({
        surface: 'project',
        resourceId: '  /workspace/project  ',
      }),
      'project:/workspace/project'
    )
    assert.equal(
      getChatFolderSurfaceActiveKey({
        surface: 'browser',
        resourceId: 'browser-session-1',
      }),
      'browser:browser-session-1'
    )
  })
})
