import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'

import { parseRealTaskCase, transitionCampaignFailure } from '@velaros-ai/agent-lab/workload'

import {
  SystemAcceptanceTaskIds,
  SystemMarathonTaskId,
} from '../../../../src/devtools/agent-lab/CertificationTasks'
import {
  acquireCampaignLease,
  acquireCampaignStateLease,
  assertCampaignIdentity,
  createCampaignLedger,
  createMistakeNotebook,
  failureKey,
  inferRootCauseClass,
  planCampaign,
  rebaseCampaignLedger,
  reconcileMistakeNotebook,
  recordCampaignResult,
  taskDigest,
} from '../../../../src/devtools/agent-lab/Campaign'
import { createDesktopTaskCase } from '../../../../src/devtools/agent-lab/corpus/Definition'

function task(id: string, path = 'happy') {
  return parseRealTaskCase({
    schema: 'agent-lab/real-task-case@3',
    id,
    version: 1,
    createdAt: 1,
    origin: {
      kind: 'curated',
      rationale: 'real task',
      references: [{ title: 'source', url: 'https://example.com' }],
    },
    title: id,
    prompt: `complete ${id}`,
    source: 'curated',
    surface: 'system',
    coverage: {
      capability: `system.${id}`,
      objective: `complete ${id}`,
      archetype: 'transform',
      dataShapes: ['text'],
      risk: 'reversible-write',
      lifecycle: 'multi-step',
      path,
      interaction: 'autonomous',
      modelRequirement: 'text',
      dailyWeight: 1,
    },
    workspace: { adapter: 'fixture', parameters: {}, reference: 'v1', digest: null },
    acceptance: [{ id: 'truth', kind: 'file', description: 'truth', parameters: {}, gate: true }],
    privacy: { classification: 'shareable', reviewNote: 'synthetic' },
    labels: [],
  })
}

void describe('Desktop adaptive campaign', () => {
  void test('allows only one live writer and recovers a dead writer lease', async () => {
    const root = await mkdtemp(join(tmpdir(), 'velaros-campaign-lease-'))
    try {
      const active = await acquireCampaignLease(root, {
        pid: 101,
        now: 1,
        isProcessAlive: (pid) => pid === 101,
      })
      await assert.rejects(
        acquireCampaignLease(root, {
          pid: 202,
          now: 2,
          isProcessAlive: (pid) => pid === 101,
        }),
        /active writer/u
      )
      await active.release()

      const stale = await acquireCampaignLease(root, {
        pid: 303,
        now: 3,
        isProcessAlive: () => false,
      })
      const recovered = await acquireCampaignLease(root, {
        pid: 404,
        now: 4,
        isProcessAlive: () => false,
      })
      await stale.release()
      assert.equal(recovered.owner.pid, 404)
      await recovered.release()
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  void test('serializes different campaign directories through their shared mistake notebook', async () => {
    const root = await mkdtemp(join(tmpdir(), 'velaros-campaign-state-lease-'))
    const notebookPath = join(root, 'mistakes', 'system.json')
    try {
      const active = await acquireCampaignStateLease(join(root, 'campaign-a'), notebookPath, {
        pid: 101,
        now: 1,
        isProcessAlive: (pid) => pid === 101,
      })
      await assert.rejects(
        acquireCampaignStateLease(join(root, 'campaign-b'), notebookPath, {
          pid: 202,
          now: 2,
          isProcessAlive: (pid) => pid === 101,
        }),
        /active writer/u
      )
      await active.release()
      const next = await acquireCampaignStateLease(join(root, 'campaign-b'), notebookPath, {
        pid: 202,
        now: 3,
        isProcessAlive: () => false,
      })
      await next.release()
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  void test('keeps ten unique acceptance tasks and one separate marathon', () => {
    assert.equal(SystemAcceptanceTaskIds.length, 10)
    assert.equal(new Set(SystemAcceptanceTaskIds).size, 10)
    assert.equal(SystemAcceptanceTaskIds.includes(SystemMarathonTaskId), false)
    assert.equal(SystemMarathonTaskId, 'system-101-night-operations-marathon')
  })

  void test('stops after recording a failure and reuses an unchanged pass', () => {
    const cases = [task('a'), task('b', 'boundary')]
    let ledger = createCampaignLedger({
      surface: 'system',
      executorId: 'velar-internal',
      runtimeDigest: 'runtime-1',
      now: 1,
    })
    let notebook = createMistakeNotebook({
      surface: 'system',
      executorId: 'velar-internal',
      now: 1,
    })
    ;({ ledger, notebook } = recordCampaignResult({
      ledger,
      notebook,
      task: cases[0]!,
      outcome: 'pass',
      detail: 'ok',
      output: '/run/a',
      provider: 'test-provider',
      model: 'auto-model',
      now: 2,
    }))
    ;({ ledger, notebook } = recordCampaignResult({
      ledger,
      notebook,
      task: cases[1]!,
      outcome: 'fail',
      detail: 'real-task-acceptance: missing output',
      output: '/run/b',
      provider: 'test-provider',
      model: 'auto-model',
      now: 3,
    }))

    const plan = planCampaign({ cases, ledger, notebook, limit: 10 })
    assert.deepEqual(plan.selected, [])
    assert.equal(plan.blockedFailureKeys.length, 1)
  })

  void test('keeps attrition in campaign evidence without polluting the mistake notebook', () => {
    assert.equal(
      inferRootCauseClass('void', 'environment-drift: fixture unavailable'),
      'environment'
    )
    assert.equal(
      inferRootCauseClass('fail', 'invalid tool arguments schema'),
      'parameter-validation'
    )
    assert.equal(inferRootCauseClass('fail', 'unknown tool alias'), 'tool-contract')
    assert.equal(inferRootCauseClass('fail', 'acceptance output differs'), 'unknown')

    const cases = [task('environment-retry')]
    const initial = recordCampaignResult({
      ledger: createCampaignLedger({
        surface: 'system',
        executorId: 'velar-internal',
        runtimeDigest: 'runtime-1',
        now: 1,
      }),
      notebook: createMistakeNotebook({
        surface: 'system',
        executorId: 'velar-internal',
        now: 1,
      }),
      task: cases[0]!,
      outcome: 'void',
      detail: 'agent-unavailable: Desktop hooks endpoint is absent',
      output: '/run/environment-retry',
      provider: null,
      model: null,
      now: 2,
    })

    assert.equal(initial.failureKey, null)
    assert.deepEqual(initial.notebook.failures, [])
    assert.equal(initial.ledger.entries['environment-retry']?.outcome, 'void')
    assert.deepEqual(
      planCampaign({
        cases,
        ledger: initial.ledger,
        notebook: initial.notebook,
        limit: 1,
      }).selected.map((entry) => entry.id),
      ['environment-retry']
    )
  })

  void test('invalidates only the edited task while a runtime change invalidates every task', () => {
    const originalA = task('a')
    const originalB = task('b')
    let ledger = createCampaignLedger({
      surface: 'system',
      executorId: 'velar-internal',
      runtimeDigest: 'runtime-1',
      now: 1,
    })
    let notebook = createMistakeNotebook({
      surface: 'system',
      executorId: 'velar-internal',
      now: 1,
    })
    for (const [index, input] of [originalA, originalB].entries()) {
      ;({ ledger, notebook } = recordCampaignResult({
        ledger,
        notebook,
        task: input,
        outcome: 'pass',
        detail: 'ok',
        output: `/run/${input.id}`,
        provider: 'test-provider',
        model: 'auto-model',
        now: index + 2,
      }))
    }

    const editedA = { ...originalA, prompt: 'a corrected unambiguous task' }
    const taskEditPlan = planCampaign({
      cases: [editedA, originalB],
      ledger,
      notebook,
      limit: 2,
    })
    assert.deepEqual(
      taskEditPlan.selected.map((entry) => entry.id),
      ['a']
    )
    assert.deepEqual(taskEditPlan.reusedTaskIds, ['b'])

    assert.throws(
      () =>
        assertCampaignIdentity({
          ledger,
          notebook,
          surface: 'system',
          executorId: 'velar-internal',
          runtimeDigest: 'runtime-2',
        }),
      /runtime/u
    )
  })

  void test('includes corpus fixture truth in the per-task digest', () => {
    const definition = {
      id: 'fixture-truth',
      title: 'fixture truth',
      prompt: 'read input and write output',
      surface: 'system' as const,
      coverage: task('fixture-truth').coverage,
      fixture: { files: [{ path: 'input/value.txt', content: 'before\n' }] },
      acceptance: task('fixture-truth').acceptance,
      labels: [],
    }
    const before = createDesktopTaskCase(definition)
    const after = createDesktopTaskCase({
      ...definition,
      fixture: { files: [{ path: 'input/value.txt', content: 'after\n' }] },
    })
    assert.notEqual(before.workspace.digest, after.workspace.digest)
    assert.notEqual(taskDigest(before), taskDigest(after))
  })

  void test('rebases only passing reviewed evidence and records the dropped scope', () => {
    const cases = [task('pass'), task('changed'), task('fail'), task('removed')]
    let ledger = createCampaignLedger({
      surface: 'system',
      executorId: 'velar-internal',
      runtimeDigest: 'runtime-1',
      now: 1,
    })
    let notebook = createMistakeNotebook({
      surface: 'system',
      executorId: 'velar-internal',
      now: 1,
    })
    for (const [index, input] of cases.entries()) {
      ;({ ledger, notebook } = recordCampaignResult({
        ledger,
        notebook,
        task: input,
        outcome: input.id === 'fail' ? 'fail' : 'pass',
        detail: input.id === 'fail' ? 'acceptance: wrong output' : 'ok',
        output: `/run/${input.id}`,
        provider: 'test-provider',
        model: 'auto-model',
        now: index + 2,
      }))
    }
    const rebased = rebaseCampaignLedger({
      ledger,
      cases: [cases[0]!, { ...cases[1]!, prompt: 'changed task prompt' }, cases[2]!],
      runtimeDigest: 'runtime-2',
      reason: 'identity-only harness refactor',
      now: 10,
    })
    assert.deepEqual(Object.keys(rebased.entries), ['pass'])
    assert.equal(rebased.runtimeDigest, 'runtime-2')
    assert.deepEqual(rebased.rebases?.[0]?.droppedTaskIds, ['changed', 'fail', 'removed'])
  })

  void test('treats the rebased ledger as proof authority for the mistake notebook', () => {
    const cases = [task('proof-a'), task('proof-b')]
    let ledger = createCampaignLedger({
      surface: 'system',
      executorId: 'velar-internal',
      runtimeDigest: 'runtime-1',
      now: 1,
    })
    let notebook = createMistakeNotebook({
      surface: 'system',
      executorId: 'velar-internal',
      now: 1,
    })
    notebook = {
      ...notebook,
      failures: [
        transitionCampaignFailure({
          failure: transitionCampaignFailure({
            failure: {
              key: 'evaluation:line-ending',
              classification: 'evaluation-design',
              state: 'open',
              capability: 'system.write',
              affectedTaskIds: ['proof-a'],
              proofTaskIds: [],
              passedProofTaskIds: [],
              occurrences: 1,
              firstSeenAt: 1,
              lastSeenAt: 1,
              detail: 'strict final line ending',
              rootCause: null,
              fixReference: null,
            },
            state: 'diagnosed',
            rootCause: 'verifier required a terminal newline',
          }),
          state: 'fixed',
          fixReference: 'verifier:line-ending',
          proofTaskIds: ['proof-a', 'proof-b'],
        }),
      ],
    }
    for (const [index, input] of cases.entries()) {
      ;({ ledger, notebook } = recordCampaignResult({
        ledger,
        notebook,
        task: input,
        outcome: 'pass',
        detail: 'ok',
        output: `/run/${input.id}`,
        provider: 'test-provider',
        model: 'auto-model',
        now: index + 2,
      }))
    }
    assert.equal(notebook.failures[0]?.state, 'closed')

    const rebased = rebaseCampaignLedger({
      ledger,
      cases,
      runtimeDigest: 'runtime-2',
      reason: 'runtime behavior changed',
      dropTaskIds: new Set(cases.map((entry) => entry.id)),
      now: 10,
    })
    const reconciled = reconcileMistakeNotebook({ notebook, ledger: rebased, cases, now: 10 })
    assert.equal(reconciled.failures[0]?.state, 'fixed')
    assert.deepEqual(reconciled.failures[0]?.passedProofTaskIds, [])
  })

  void test('keeps current-runtime proof collected by another campaign ledger', () => {
    const cases = [task('proof-a'), task('proof-b')]
    let notebook = createMistakeNotebook({
      surface: 'system',
      executorId: 'velar-internal',
      now: 1,
    })
    notebook = {
      ...notebook,
      failures: [
        transitionCampaignFailure({
          failure: transitionCampaignFailure({
            failure: {
              key: 'evaluation:shared-proof',
              classification: 'evaluation-design',
              state: 'open',
              capability: 'system.write',
              affectedTaskIds: ['proof-a'],
              proofTaskIds: [],
              passedProofTaskIds: [],
              occurrences: 1,
              firstSeenAt: 1,
              lastSeenAt: 1,
              detail: 'shared proof was overwritten',
              rootCause: null,
              fixReference: null,
            },
            state: 'diagnosed',
            rootCause: 'each campaign reconciled a global notebook against a local ledger',
          }),
          state: 'fixed',
          fixReference: 'agent-lab:global-proof-evidence',
          proofTaskIds: ['proof-a', 'proof-b'],
        }),
      ],
    }
    const campaignA = recordCampaignResult({
      ledger: createCampaignLedger({
        surface: 'system',
        executorId: 'velar-internal',
        runtimeDigest: 'runtime-1',
        now: 1,
      }),
      notebook,
      task: cases[0]!,
      outcome: 'pass',
      detail: 'ok',
      output: '/run/a',
      provider: 'test-provider',
      model: 'auto-model',
      now: 2,
    })
    const campaignB = recordCampaignResult({
      ledger: createCampaignLedger({
        surface: 'system',
        executorId: 'velar-internal',
        runtimeDigest: 'runtime-1',
        now: 1,
      }),
      notebook: campaignA.notebook,
      task: cases[1]!,
      outcome: 'pass',
      detail: 'ok',
      output: '/run/b',
      provider: 'test-provider',
      model: 'auto-model',
      now: 3,
    })
    const reconciled = reconcileMistakeNotebook({
      notebook: campaignB.notebook,
      ledger: campaignB.ledger,
      cases,
      now: 4,
    })

    assert.equal(reconciled.failures[0]?.state, 'closed')
    assert.deepEqual(reconciled.failures[0]?.passedProofTaskIds, ['proof-a', 'proof-b'])
    assert.deepEqual(Object.keys(reconciled.evidence).sort(), ['proof-a', 'proof-b'])
  })

  void test('clusters detail variations by complete capability and failure stage', () => {
    const input = task('daily-brief')
    const first = failureKey({
      task: input,
      classification: 'evaluation-design',
      detail: 'real-task-acceptance: missing text: 61600',
    })
    const second = failureKey({
      task: input,
      classification: 'evaluation-design',
      detail: 'real-task-acceptance: missing tools: system:processes',
    })
    assert.equal(first, second)
    assert.match(first, /^evaluation-design:system\.daily-brief:/u)
  })

  void test('keeps distinct acceptance assertions as separate mistake records', () => {
    const input = task('scoped-search')
    const exactFormat = failureKey({
      task: input,
      classification: 'evaluation-design',
      detail: 'real-task-acceptance: expected-file: output.txt does not exactly match',
    })
    const missingCurrentArtifact = failureKey({
      task: input,
      classification: 'evaluation-design',
      detail: 'real-task-acceptance: expected-content: output.txt is missing',
    })

    assert.notEqual(exactFormat, missingCurrentArtifact)
  })
})
