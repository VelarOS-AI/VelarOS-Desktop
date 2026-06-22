/**
 * @test-meta
 * title: Dispatch agent tool
 * summary: 工具 · dispatch_agent 统一当前工作区子 Agent 与跨工作区后台派发语义。
 * area: tools
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { WorkspaceEnvelopeStatus } from '@velaros/agent-runtime'
import { parseSubAgentToolResult } from '@velaros/agent-runtime'

import { dispatchAgentTools } from '../../../main/tools/collections/builtin/DispatchAgent.tool'

test('dispatch_agent keeps current workspace dispatch as the default target', async () => {
  const calls: unknown[] = []
  const result = await dispatchAgentTools.dispatch_agent.execute({
    agent_name: 'Scout',
    subagent_type: 'explore',
    tool_scope: 'type_default',
    tool_categories: [],
    prompt: 'Read src/auth and summarize the login flow.',
    description: 'Scan auth module',
    mode: 'sync',
    interrupt: false,
  }, {
    dispatchSubAgent: async (input: unknown) => {
      calls.push(input)
      return 'current workspace result'
    },
  } as any)

  assert.equal(result, 'current workspace result')
  assert.deepEqual(calls, [
    {
      agentName: 'Scout',
      subagentType: 'explore',
      toolScope: 'type_default',
      toolCategories: [],
      prompt: 'Read src/auth and summarize the login flow.',
      description: 'Scan auth module',
      threadId: undefined,
      mode: 'sync',
      readonly: undefined,
      model: undefined,
      routeCategory: undefined,
      attachments: undefined,
      interrupt: false,
    },
  ])
})

test('dispatch_agent submits workspace proxy targets without blocking the current workspace', async () => {
  const dispatchCalls: unknown[] = []
  const crewCalls: unknown[] = []
  const result = await dispatchAgentTools.dispatch_agent.execute({
    target: {
      kind: 'project',
      workspace_id: 'project-2',
    },
    agent_name: 'Scout',
    subagent_type: 'explore',
    tool_scope: 'type_default',
    tool_categories: [],
    prompt: 'Read package.json and summarize test scripts.',
    description: 'Inspect target package scripts',
    mode: 'sync',
    readonly: true,
    interrupt: false,
  } as any, {
    dispatchSubAgent: async (input: unknown) => {
      dispatchCalls.push(input)
      return 'unexpected current workspace result'
    },
    workspaceCrew: {
      isPrincipal: () => true,
      submit: async (input: unknown) => {
        crewCalls.push(input)
        return {
          envelopeId: 'env-1',
          correlationId: 'correlation-1',
          status: WorkspaceEnvelopeStatus.Accepted,
          summary: 'Workspace envelope accepted.',
          artifacts: [],
        }
      },
    },
  } as any)

  assert.deepEqual(dispatchCalls, [])
  assert.deepEqual(crewCalls, [
    {
      targetInstanceId: 'project-2',
      verb: 'notify',
      prompt: 'Read package.json and summarize test scripts.',
      readonly: true,
      priority: 'normal',
      deadlineMs: 30_000,
      idempotencyKey: 'project-2:Inspect target package scripts',
      contextRefs: [],
    },
  ])

  const parsed = parseSubAgentToolResult(result)
  assert.equal(parsed?.thread_id, 'workspace:project-2:env-1')
  assert.equal(parsed?.status, 'running')
  assert.equal(parsed?.summary, 'Workspace envelope accepted.')
})

test('dispatch_agent treats explicit system target without workspace_id as current-space dispatch', async () => {
  const calls: unknown[] = []
  const result = await dispatchAgentTools.dispatch_agent.execute({
    target: {
      kind: 'system',
    },
    agent_name: 'Beacon',
    subagent_type: 'shell',
    tool_scope: 'type_default',
    tool_categories: [],
    prompt: 'Inspect the local runtime environment.',
    description: 'Inspect system runtime',
    mode: 'sync',
    interrupt: false,
  } as any, {
    dispatchSubAgent: async (input: unknown) => {
      calls.push(input)
      return 'system dispatch result'
    },
    workspaceCrew: {
      isPrincipal: () => true,
      submit: async () => {
        throw new Error('unexpected workspace proxy dispatch')
      },
    },
  } as any)

  assert.equal(result, 'system dispatch result')
  assert.equal(calls.length, 1)
})
