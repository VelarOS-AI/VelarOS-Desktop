/**
 * @test-meta
 * title: Workspace delegate tool
 * summary: 工具 · workspace_delegate 必须是主 Agent 专用的只读 Crew 编排入口。
 * area: tools
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { WorkspaceEnvelopeStatus } from '@velaros/agent-runtime'

import { workspaceDelegateTools } from '../../../main/tools/collections/builtin/WorkspaceDelegate.tool'
import { getToolCategoryId } from '../../../main/tools/ToolCollections'

test('workspace_delegate is a principal-only control tool', () => {
  const tool = workspaceDelegateTools.workspace_delegate

  assert.equal(tool.role, 'control')
  assert.equal(getToolCategoryId('workspace_delegate'), 'general')
  assert.match(tool.description, /readonly=true/)
  assert.match(tool.description, /query/)
  assert.match(tool.description, /notify/)
  assert.match(tool.description, /target_instance_id/)
  assert.match(tool.description, /transcript/)
  assert.equal(tool.isAvailable?.({} as any), false)
  assert.equal(tool.isAvailable?.({
    workspaceCrew: {
      isPrincipal: () => false,
      submit: async () => {
        throw new Error('unexpected')
      },
      delegate: async () => {
        throw new Error('unexpected')
      },
    },
  } as any), false)
  assert.equal(tool.isAvailable?.({
    workspaceCrew: {
      isPrincipal: () => true,
      submit: async () => {
        throw new Error('unexpected')
      },
      delegate: async () => {
        throw new Error('unexpected')
      },
    },
  } as any), true)
})

test('workspace_delegate forwards readonly delegate envelopes through crew context', async () => {
  const calls: unknown[] = []
  const result = await workspaceDelegateTools.workspace_delegate.execute({
    verb: 'delegate',
    target_instance_id: 'instance-b',
    prompt: 'Read package.json scripts.',
    priority: 'normal',
    deadline_ms: 5_000,
    idempotency_key: 'delegate-1',
    context_refs: [
      {
        artifact_id: 'artifact-1',
        kind: 'file',
        label: 'request.md',
        ref: 'sha256:abc',
      },
    ],
    readonly: true,
  }, {
    workspaceCrew: {
      isPrincipal: () => true,
      submit: async (input: unknown) => {
        calls.push(input)
        return {
          envelopeId: 'env-1',
          correlationId: 'correlation-1',
          status: WorkspaceEnvelopeStatus.Completed,
          summary: 'scripts checked',
          artifacts: [],
        }
      },
    },
  } as any)

  assert.deepEqual(calls, [
    {
      targetInstanceId: 'instance-b',
      verb: 'delegate',
      prompt: 'Read package.json scripts.',
      readonly: true,
      priority: 'normal',
      deadlineMs: 5_000,
      idempotencyKey: 'delegate-1',
      contextRefs: [
        {
          artifactId: 'artifact-1',
          kind: 'file',
          label: 'request.md',
          ref: 'sha256:abc',
        },
      ],
    },
  ])
  assert.equal(result.status, WorkspaceEnvelopeStatus.Completed)
})

test('workspace_delegate forwards query and notify envelope metadata through crew submit', async () => {
  const calls: unknown[] = []
  const result = await workspaceDelegateTools.workspace_delegate.execute({
    verb: 'notify',
    target_instance_id: 'instance-b',
    prompt: 'Project A finished an API rename.',
    priority: 'background',
    deadline_ms: 5_000,
    idempotency_key: 'notify-1',
    context_refs: [],
    readonly: true,
  }, {
    workspaceCrew: {
      isPrincipal: () => true,
      submit: async (input: unknown) => {
        calls.push(input)
        return {
          envelopeId: 'env-notify',
          correlationId: 'correlation-notify',
          status: WorkspaceEnvelopeStatus.Accepted,
          summary: 'queued',
          artifacts: [],
        }
      },
    },
  } as any)

  assert.deepEqual(calls, [
    {
      targetInstanceId: 'instance-b',
      verb: 'notify',
      prompt: 'Project A finished an API rename.',
      readonly: true,
      priority: 'background',
      deadlineMs: 5_000,
      idempotencyKey: 'notify-1',
      contextRefs: [],
    },
  ])
  assert.equal(result.status, WorkspaceEnvelopeStatus.Accepted)
})

test('workspace_delegate routes write delegates with readonly=false', async () => {
  const calls: unknown[] = []
  const result = await workspaceDelegateTools.workspace_delegate.execute({
    target_instance_id: 'instance-b',
    verb: 'delegate',
    prompt: 'Edit package.json.',
    deadline_ms: 5_000,
    idempotency_key: 'delegate-write',
    readonly: false,
    priority: 'normal',
    context_refs: [],
  } as any, {
    workspaceCrew: {
      isPrincipal: () => true,
      submit: async (input: unknown) => {
        calls.push(input)
        return {
          envelopeId: 'env-write',
          correlationId: 'correlation-write',
          status: WorkspaceEnvelopeStatus.Completed,
          summary: 'applied the edit',
          artifacts: [],
        }
      },
      delegate: async () => {
        throw new Error('unexpected')
      },
    },
  } as any)

  assert.equal(calls.length, 1)
  assert.equal((calls[0] as { readonly: boolean }).readonly, false)
  assert.equal((calls[0] as { verb: string }).verb, 'delegate')
  assert.equal(result.status, WorkspaceEnvelopeStatus.Completed)
})
