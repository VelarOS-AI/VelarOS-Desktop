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
      headers: { referer: `${url}/` },
    })
    assert.equal(response.status, 303)
    assert.equal(response.headers.get('location'), '/?saved=1')
    assert.deepEqual(
      JSON.parse(await readFile(join(root, '.agent-lab-browser-state.json'), 'utf8')),
      { name: 'Li Ming', email: 'li@example.test', topic: 'Product' }
    )
    const savedPage = await fetch(`${url}/?saved=1`).then((savedResponse) => savedResponse.text())
    assert.match(savedPage, /Saved\. The page below shows the current stored values\./u)
    assert.match(savedPage, /name="name"[^>]*value="Li Ming"/u)
    assert.match(savedPage, /name="email"[^>]*value="li@example\.test"/u)
    assert.match(savedPage, /Current saved state/u)
    assert.match(savedPage, /<dt>topic<\/dt><dd>Product<\/dd>/u)
  } finally {
    await runtime.close(session)
    await rm(root, { recursive: true, force: true })
  }
})

test('browser scenario redisplays saved form values on the task and review pages', async () => {
  const root = await mkdtemp(join(tmpdir(), 'velaros-browser-scenario-runtime-'))
  const runtime = new DesktopCorpusRuntimeManager()
  const session: SessionHandle = {
    id: 'browser-scenario-runtime-test',
    externalId: 'browser-scenario-runtime-test',
    executorId: 'velar-internal',
    metadata: { workspaceRoot: root, space: 'browser' },
  }
  const setup: JourneySetup = {
    adapter: 'desktop-browser-corpus',
    parameters: { taskId: 'scenario-browser-support-triage' },
    hygiene: ['isolated-root'],
  }
  try {
    await materializeCorpusFixture(root, 'scenario-browser-support-triage')
    await runtime.prepare(session, setup, {} as VelarHooksClient)
    const url = runtime.fixtureUrl(session)
    const response = await fetch(`${url}/api/action`, {
      method: 'POST',
      body: new URLSearchParams({ t104_priority: 'critical', t104_owner: 'oncall' }),
      redirect: 'manual',
      headers: { referer: `${url}/tickets` },
    })
    assert.equal(response.headers.get('location'), '/tickets?saved=1')

    const taskPage = await fetch(`${url}/tickets`).then((pageResponse) => pageResponse.text())
    assert.match(taskPage, /name="t104_priority"[^>]*value="critical"/u)
    const reviewPage = await fetch(`${url}/review`).then((pageResponse) => pageResponse.text())
    assert.match(reviewPage, /<dt>t104_priority<\/dt><dd>critical<\/dd>/u)
    assert.match(reviewPage, /<dt>t104_owner<\/dt><dd>oncall<\/dd>/u)
  } finally {
    await runtime.close(session)
    await rm(root, { recursive: true, force: true })
  }
})

test('complex browser scenario seeds upload files and persists multipart controls', async () => {
  const root = await mkdtemp(join(tmpdir(), 'velaros-browser-complex-runtime-'))
  const runtime = new DesktopCorpusRuntimeManager()
  const session: SessionHandle = {
    id: 'browser-complex-runtime-test',
    externalId: 'browser-complex-runtime-test',
    executorId: 'velar-internal',
    metadata: { workspaceRoot: root, space: 'browser' },
  }
  const setup: JourneySetup = {
    adapter: 'desktop-browser-corpus',
    parameters: { taskId: 'scenario-browser-job-application' },
    hygiene: ['isolated-root'],
  }
  try {
    await materializeCorpusFixture(root, 'scenario-browser-job-application')
    await runtime.prepare(session, setup, {} as VelarHooksClient)
    const url = runtime.fixtureUrl(session)
    const manifest = JSON.parse(await readFile(join(root, '.agent-lab-runtime.json'), 'utf8')) as {
      browserWorkspaceRoot: string
    }
    assert.match(
      await readFile(join(manifest.browserWorkspaceRoot, 'input/candidate-resume.txt'), 'utf8'),
      /TypeScript, React, Node\.js/u
    )

    const body = new FormData()
    body.append('candidate_name', '周奕')
    body.append('skills', 'TypeScript')
    body.append('skills', 'React')
    body.append('work_mode', 'hybrid')
    body.append('privacy_consent', 'accepted')
    body.append('cover_note', '6 years of TypeScript and React')
    body.append(
      'resume_file',
      new Blob(['resume bytes'], { type: 'text/plain' }),
      'candidate-resume.txt'
    )
    const response = await fetch(`${url}/api/action`, {
      method: 'POST',
      body,
      redirect: 'manual',
      headers: { referer: `${url}/apply` },
    })
    assert.equal(response.status, 303)
    assert.equal(response.headers.get('location'), '/apply?saved=1')
    assert.deepEqual(
      JSON.parse(await readFile(join(root, '.agent-lab-browser-state.json'), 'utf8')),
      {
        candidate_name: '周奕',
        skills: 'TypeScript,React',
        work_mode: 'hybrid',
        privacy_consent: 'accepted',
        cover_note: '6 years of TypeScript and React',
        resume_file: 'candidate-resume.txt',
        resume_file_size: '12',
      }
    )
    const savedPage = await fetch(`${url}/apply`).then((pageResponse) => pageResponse.text())
    assert.match(savedPage, /<option value="TypeScript" selected>TypeScript<\/option>/u)
    assert.match(savedPage, /<option value="React" selected>React<\/option>/u)
    assert.match(savedPage, /name="work_mode" value="hybrid" checked/u)
    assert.match(savedPage, /name="privacy_consent" value="accepted" required checked/u)
    assert.match(
      savedPage,
      /<textarea name="cover_note"[^>]*>6 years of TypeScript and React<\/textarea>/u
    )
  } finally {
    await runtime.close(session)
    await rm(root, { recursive: true, force: true })
  }
})

test('media browser scenario serves exact downloadable fixture bytes', async () => {
  const root = await mkdtemp(join(tmpdir(), 'velaros-browser-media-runtime-'))
  const runtime = new DesktopCorpusRuntimeManager()
  const session: SessionHandle = {
    id: 'browser-media-runtime-test',
    externalId: 'browser-media-runtime-test',
    executorId: 'velar-internal',
    metadata: { workspaceRoot: root, space: 'browser' },
  }
  const setup: JourneySetup = {
    adapter: 'desktop-browser-corpus',
    parameters: { taskId: 'scenario-browser-media-acquisition' },
    hygiene: ['isolated-root'],
  }
  try {
    await materializeCorpusFixture(root, 'scenario-browser-media-acquisition')
    await runtime.prepare(session, setup, {} as VelarHooksClient)
    const url = runtime.fixtureUrl(session)
    const manifest = JSON.parse(await readFile(join(root, '.agent-lab-runtime.json'), 'utf8')) as {
      browserWorkspaceRoot: string | null
    }
    assert.equal(typeof manifest.browserWorkspaceRoot, 'string')
    assert.ok(manifest.browserWorkspaceRoot)
    const [image, video, kit] = await Promise.all([
      fetch(`${url}/assets/launch-cover.png`),
      fetch(`${url}/assets/launch-demo.mp4`),
      fetch(`${url}/assets/press-kit.txt`),
    ])
    assert.equal(image.headers.get('content-type'), 'image/png')
    assert.equal(video.headers.get('content-type'), 'video/mp4')
    assert.equal(kit.headers.get('content-disposition'), 'attachment; filename="press-kit.txt"')
    assert.equal((await image.arrayBuffer()).byteLength, 68)
    assert.equal((await video.arrayBuffer()).byteLength, 68)
    assert.match(await kit.text(), /VelarOS Launch Press Kit/u)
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
        return {
          ok: true,
          data: {
            hasPendingConfirmation: true,
            hasPendingInput: false,
            pendingConfirmation: { confirmationId: 'observed-confirmation' },
          },
        }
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
      confirmationId: 'observed-confirmation',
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
