import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import type { VelarHooksClient } from '@velaros-ai/agent-lab/drivers'
import type { JourneySetup, SessionHandle } from '@velaros-ai/agent-lab/protocol'

import {
  DesktopCorpusRuntimeManager,
  scheduleProposalInputs,
} from '../../../../src/devtools/agent-lab/corpus/CorpusRuntime'
import { materializeCorpusFixture } from '../../../../src/devtools/agent-lab/corpus/FixtureMaterializer'

test('schedule proposal projection accepts only canonical tool calls', () => {
  const proposal = {
    name: '每日收尾提醒',
    prompt: '整理当天未完成事项',
    rrule: 'FREQ=DAILY;BYHOUR=18;BYMINUTE=30',
    timezone: 'Asia/Shanghai',
    space: 'system',
  }
  const captured = scheduleProposalInputs({
    turns: [
      {
        assistantResponse: [
          { type: 'tool-call', toolName: 'schedule:propose', input: proposal },
          { type: 'tool-result', toolName: 'schedule:propose', output: { proposed: true } },
          { type: 'tool-call', name: 'schedule:propose', input: { name: 'legacy' } },
        ],
      },
    ],
  })

  assert.deepEqual(captured, [proposal])
})

test('browser corpus owns its deterministic site URL and persists submitted server state', async () => {
  const root = await mkdtemp(join(tmpdir(), 'velaros-browser-runtime-'))
  const runtime = new DesktopCorpusRuntimeManager()
  const session: SessionHandle = {
    id: 'browser-runtime-test',
    externalId: 'browser-runtime-test',
    executorId: 'velar-internal',
    metadata: { workspaceRoot: root, space: 'browser' },
  }
  const setup: JourneySetup = {
    adapter: 'desktop-browser-corpus',
    parameters: { taskId: 'browser-041-submit-contact-form' },
    hygiene: ['isolated-root'],
  }
  try {
    await materializeCorpusFixture(root, 'browser-041-submit-contact-form')
    await runtime.prepare(session, setup, {} as VelarHooksClient)
    const url = runtime.fixtureUrl(session)
    const page = await fetch(url).then((response) => response.text())
    assert.match(page, /填写联系表单/u)

    const body = new URLSearchParams({
      name: 'Li Ming',
      email: 'li@example.test',
      topic: 'Product',
    })
    const response = await fetch(`${url}/api/action`, {
      method: 'POST',
      body,
      redirect: 'manual',
    })
    assert.equal(response.status, 303)
    assert.deepEqual(
      JSON.parse(await readFile(join(root, '.agent-lab-browser-state.json'), 'utf8')),
      { name: 'Li Ming', email: 'li@example.test', topic: 'Product' }
    )
  } finally {
    await runtime.close(session)
    await rm(root, { recursive: true, force: true })
  }
})

test('scripted ask-user choice resolves the real confirmation card with submitted values', async () => {
  const root = await mkdtemp(join(tmpdir(), 'velaros-system-runtime-'))
  const runtime = new DesktopCorpusRuntimeManager()
  const session: SessionHandle = {
    id: 'system-runtime-test',
    externalId: 'system-runtime-external',
    executorId: 'velar-internal',
    metadata: { workspaceRoot: root, space: 'system' },
  }
  const setup: JourneySetup = {
    adapter: 'desktop-system-corpus',
    parameters: { taskId: 'system-099-ask-for-missing-format' },
    hygiene: ['isolated-root'],
  }
  const commands: unknown[] = []
  const client = {
    command: async (command: Readonly<Record<string, unknown>>) => {
      commands.push(command)
      if (command.kind === 'get_runtime_status') {
        return { ok: true, data: { hasPendingConfirmation: true, hasPendingInput: false } }
      }
      return { ok: true, data: {} }
    },
  } as unknown as VelarHooksClient
  try {
    await materializeCorpusFixture(root, 'system-099-ask-for-missing-format')
    await runtime.prepare(session, setup, client)
    assert.equal(await runtime.resolvePendingInteraction(session, client), true)
    assert.deepEqual(commands.at(-1), {
      kind: 'resolve_confirmation',
      sessionId: 'system-runtime-external',
      approved: true,
      cardResults: [
        {
          cardId: 'ask_user',
          actionKind: 'submit_form',
          approved: true,
          values: { q0: 'PDF' },
        },
      ],
    })
  } finally {
    await runtime.close(session)
    await rm(root, { recursive: true, force: true })
  }
})

test('shared workspace recovery is owned only by the fixture currently materialized there', async () => {
  const root = await mkdtemp(join(tmpdir(), 'velaros-shared-runtime-'))
  const runtime = new DesktopCorpusRuntimeManager()
  const session: SessionHandle = {
    id: 'shared-runtime-test',
    externalId: 'shared-runtime-test',
    executorId: 'velar-internal',
    metadata: { workspaceRoot: root, space: 'system' },
  }
  const setup = (taskId: string): JourneySetup => ({
    adapter: 'desktop-system-corpus',
    parameters: { taskId },
    hygiene: ['shared-workspace'],
  })
  try {
    await materializeCorpusFixture(root, 'system-068-create-budget-spreadsheet')
    await runtime.prepare(
      session,
      setup('system-068-create-budget-spreadsheet'),
      {} as VelarHooksClient
    )
    assert.equal(
      await runtime.ownsExisting(session, setup('system-068-create-budget-spreadsheet')),
      true
    )
    assert.equal(
      await runtime.ownsExisting(session, setup('system-070-create-dated-spreadsheet')),
      false
    )
  } finally {
    await runtime.close(session)
    await rm(root, { recursive: true, force: true })
  }
})
