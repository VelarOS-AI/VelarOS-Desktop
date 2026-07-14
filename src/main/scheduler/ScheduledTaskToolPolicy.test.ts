import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'

import { resolveScheduledTaskToolPolicy } from './ScheduledTaskToolPolicy'

const ForbiddenUnattendedTools = [
  'dispatch_agent',
  'tool_map',
  'tool_read',
  'tool_replace',
  'ask_user',
  'show_user_action_cards',
  'action_card_read_me',
  'request_confirmation',
  'read_background_job_output',
  'wait_background_jobs',
  'cancel_background_job',
  'propose_scheduled_task',
  'list_scheduled_tasks',
  'run_scheduled_task_now',
  'send_system_notification',
  'suggest_system_tool_install',
  'workbench_switch_workspace',
  'workbench_editor',
  'show_widget',
] as const

void describe('scheduled task tool policy', () => {
  for (const space of Object.values(WorkspaceSpaceKind)) {
    void test(`removes collaboration, UI and recursive scheduling tools in ${space}`, () => {
      const policy = resolveScheduledTaskToolPolicy({
        space,
        promptFeatures: [],
        goalMode: false,
      })

      ForbiddenUnattendedTools.forEach((toolName) => {
        assert.equal(policy.tools.includes(toolName), false, toolName)
      })
      assert.equal(new Set(policy.tools).size, policy.tools.length)
    })
  }

  void test('uses different positive capabilities for system, project and browser tasks', () => {
    const system = resolveScheduledTaskToolPolicy({
      space: WorkspaceSpaceKind.System,
      promptFeatures: [],
      goalMode: false,
    })
    const project = resolveScheduledTaskToolPolicy({
      space: WorkspaceSpaceKind.Project,
      promptFeatures: [],
      goalMode: false,
    })
    const browser = resolveScheduledTaskToolPolicy({
      space: WorkspaceSpaceKind.Browser,
      promptFeatures: [],
      goalMode: false,
    })

    assert.ok(system.tools.includes('bash'))
    assert.equal(system.tools.includes('open'), false)
    assert.ok(project.tools.includes('ws_read'))
    assert.ok(project.tools.includes('ws_edit'))
    assert.ok(project.tools.includes('ws_run_command'))
    assert.equal(project.tools.includes('bash'), false)
    assert.ok(browser.tools.includes('browser_act'))
    assert.equal(browser.tools.includes('browser_show_page'), false)
    assert.equal(browser.tools.includes('browser_hide_page'), false)
    assert.equal(browser.tools.includes('browser_upload_file'), false)
    assert.equal(browser.tools.includes('browser_screencast'), false)
    assert.equal(browser.browserActionPolicy?.default, 'deny')
  })

  void test('only adds plan, goal and artifact tools when explicitly requested', () => {
    const policy = resolveScheduledTaskToolPolicy({
      space: WorkspaceSpaceKind.Project,
      promptFeatures: ['plan', 'html-artifact', 'computer-use', 'widget', 'proposal'],
      goalMode: true,
    })

    assert.deepEqual(policy.promptFeatures, ['plan', 'html-artifact'])
    assert.ok(policy.tools.includes('update_plan'))
    assert.ok(policy.tools.includes('create_goal'))
    assert.ok(policy.tools.includes('produce_artifact'))
    assert.equal(policy.tools.includes('show_widget'), false)
  })

  void test('limits office tools to the explicitly selected office capability', () => {
    const policy = resolveScheduledTaskToolPolicy({
      space: WorkspaceSpaceKind.Project,
      promptFeatures: ['office-document'],
      goalMode: false,
    })

    assert.ok(policy.tools.includes('create_word_document'))
    assert.equal(policy.tools.includes('create_spreadsheet'), false)
    assert.equal(policy.tools.includes('create_presentation'), false)
    assert.equal(policy.tools.includes('preview_office_document'), false)
  })
})
