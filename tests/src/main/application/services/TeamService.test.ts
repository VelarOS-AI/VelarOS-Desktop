import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { Person, Team, TeamDispatchOutcome, WorkbenchBinding } from '@velaros/ipc'
import { afterEach, expect, test } from 'bun:test'

import { createSessionAccess } from '../../../../../src/main/application/runtime/SessionAccess'
import {
  type TeamExecutionRequest,
  TeamService,
} from '../../../../../src/main/application/services/TeamService'
import { TeamStore } from '../../../../../src/main/infrastructure/storage/TeamStore'
import { createPersonTemplateFixture } from '../../../../fixtures/personTemplate'

const roots: string[] = []
const services: TeamService[] = []
const completions: Array<ReturnType<typeof Promise.withResolvers<TeamDispatchOutcome>>> = []

afterEach(async () => {
  for (const completion of completions.splice(0))
    completion.resolve({ status: 'cancelled', reason: null })
  await Promise.allSettled(services.splice(0).map((service) => service.waitForSettlements()))
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

async function fixture(
  options: {
    admit?: (request: TeamExecutionRequest, signal: AbortSignal) => Promise<void>
  } = {}
) {
  const root = await mkdtemp(join(tmpdir(), 'velaros-team-service-'))
  roots.push(root)
  const store = new TeamStore(root)
  const access = createSessionAccess()
  access.setAuthenticated(true)
  let account = 'account-one'
  const people = new Map<string, Person>()
  const person = (name: string): Person => {
    const created: Person = {
      id: randomUUID(),
      name,
      specialty: '测试专业',
      description: '测试工作。',
      tags: [],
      templateId: randomUUID(),
      templateVersion: 1,
      configuration: createPersonTemplateFixture().configuration,
      createdAt: Date.now(),
    }
    people.set(created.id, created)
    return created
  }
  const leader = person('Leader')
  const member = person('Engineer')
  const executions: Array<{ request: TeamExecutionRequest; signal: AbortSignal }> = []
  const outcomes = new Map<string, ReturnType<typeof Promise.withResolvers<TeamDispatchOutcome>>>()
  const cancelled: string[] = []
  const changes: Team[] = []
  const configuration = {
    store,
    access,
    account: () => account,
    people: {
      get: async (id: string): Promise<Person> => {
        const value = people.get(id)
        if (!value) throw new TypeError('Unknown test Person')
        return value
      },
    },
    dispatch: async (request: TeamExecutionRequest, signal: AbortSignal) => {
      executions.push({ request, signal })
      await options.admit?.(request, signal)
      request.assertCurrent()
      const completion = Promise.withResolvers<TeamDispatchOutcome>()
      completions.push(completion)
      outcomes.set(request.inputMessageId, completion)
      return { completed: completion.promise }
    },
    cancel: async (sessionId: string): Promise<void> => {
      cancelled.push(sessionId)
      const execution = executions.find((entry) => entry.request.session.id === sessionId)
      if (execution)
        outcomes.get(execution.request.inputMessageId)?.resolve({
          status: 'cancelled',
          reason: null,
        })
    },
    onChanged: (team: Team): void => {
      changes.push(team)
    },
  }
  const service = new TeamService(configuration)
  services.push(service)
  const binding: WorkbenchBinding = {
    space: 'project',
    workspaceRoot: root,
    browserSiteUrl: null,
  }
  const team = await service.create({
    expectedRevision: 0,
    name: 'Product Team',
    leaderPersonId: leader.id,
    binding,
  })
  return {
    root,
    store,
    access,
    service,
    configuration,
    leader,
    member,
    team,
    binding,
    executions,
    outcomes,
    cancelled,
    changes,
    switchAccount(next: string): void {
      account = next
    },
  }
}

async function assignedTask(f: Awaited<ReturnType<typeof fixture>>, team = f.team) {
  const staffed = await f.service.addMember({
    teamId: team.id,
    expectedRevision: team.revision,
    personId: f.member.id,
    responsibility: 'Implementation',
  })
  return f.service.createTask({
    teamId: team.id,
    expectedRevision: staffed.revision,
    title: 'Implement feature',
    description: 'Implement the requested behavior.',
    acceptanceCriteria: 'The requested behavior is verified.',
    assigneePersonId: f.member.id,
    dependsOnTaskIds: [],
    inputRefs: [],
  })
}

test('Team creation owns a Leader session with a separate directory and rejects stale revisions', async () => {
  const f = await fixture()
  expect(f.team.binding).toEqual(f.binding)
  expect(f.team.sessions[0]).toMatchObject({
    id: f.team.leaderSessionId,
    personId: f.leader.id,
    taskId: null,
    purpose: 'leader',
    binding: { space: 'system', workspaceRoot: null, browserSiteUrl: null },
  })
  const results = await Promise.allSettled([
    f.service.updateRules({ teamId: f.team.id, expectedRevision: 1, rules: 'First rule' }),
    f.service.updateRules({ teamId: f.team.id, expectedRevision: 1, rules: 'Stale rule' }),
  ])
  expect(results.map((result) => result.status)).toEqual(['fulfilled', 'rejected'])
  expect(await f.service.get({ teamId: f.team.id })).toMatchObject({
    revision: 2,
    rules: 'First rule',
  })
  f.switchAccount('account-two')
  expect(await f.service.catalog()).toEqual({ teams: [] })
  await expect(f.service.get({ teamId: f.team.id })).rejects.toMatchObject({ code: 'NOT_FOUND' })
})

test('dependencies require accepted results and completed execution does not imply Task acceptance', async () => {
  const f = await fixture()
  let team = await assignedTask(f)
  const first = team.tasks[0]
  team = await f.service.createTask({
    teamId: team.id,
    expectedRevision: team.revision,
    title: 'Dependent work',
    description: 'Use the first verified result.',
    acceptanceCriteria: 'The result is integrated.',
    assigneePersonId: f.member.id,
    dependsOnTaskIds: [first.id],
    inputRefs: [],
  })
  const secondId = team.tasks[1].id
  await expect(
    f.service.dispatchTask({
      teamId: team.id,
      expectedRevision: team.revision,
      taskId: secondId,
    })
  ).rejects.toMatchObject({ code: 'CONFLICT' })
  const receipt = await f.service.dispatchTask({
    teamId: team.id,
    expectedRevision: team.revision,
    taskId: first.id,
  })
  expect(receipt.session.binding).toEqual(f.binding)
  expect(f.executions).toHaveLength(1)
  expect(receipt.team.tasks[0].dispatches[0]).toMatchObject({
    inputMessageId: receipt.inputMessageId,
    sessionId: receipt.session.id,
    settled: null,
  })
  await expect(
    f.service.dispatchTask({
      teamId: team.id,
      expectedRevision: receipt.team.revision,
      taskId: first.id,
    })
  ).rejects.toMatchObject({ code: 'CONFLICT' })
  f.outcomes.get(receipt.inputMessageId)!.resolve({ status: 'completed', reason: null })
  await f.service.waitForSettlements()
  team = await f.service.get({ teamId: team.id })
  expect(team.tasks[0].phase).toBe('open')
  await expect(
    f.service.reviewTask({
      teamId: team.id,
      expectedRevision: team.revision,
      taskId: first.id,
      decision: 'accept',
      reason: 'Not actually submitted.',
    })
  ).rejects.toMatchObject({ code: 'CONFLICT' })
  team = await f.service.forSession(receipt.session.id).submitTaskResult({
    expectedRevision: team.revision,
    taskId: first.id,
    inputMessageId: receipt.inputMessageId,
    summary: 'The feature and its verification are ready.',
    artifacts: [{ kind: 'file', label: 'Implementation', path: 'src/feature.ts' }],
  })
  expect(team.tasks[0].phase).toBe('review')
  expect(team.tasks[0].result).toMatchObject({
    personId: f.member.id,
    inputMessageId: receipt.inputMessageId,
    artifacts: [{ kind: 'file', label: 'Implementation', path: 'src/feature.ts' }],
  })
  team = await f.service.forSession(team.leaderSessionId).reviewTask({
    expectedRevision: team.revision,
    taskId: first.id,
    decision: 'accept',
    reason: 'Verified the implementation and test result.',
  })
  expect(team.tasks[0].phase).toBe('accepted')
  await f.service.dispatchTask({
    teamId: team.id,
    expectedRevision: team.revision,
    taskId: secondId,
  })
  expect(f.executions).toHaveLength(2)
})

test('canonical session scope denies task workers and the same Leader Person in a task session', async () => {
  const f = await fixture()
  const other = await f.service.create({
    expectedRevision: 0,
    name: 'Other Team',
    leaderPersonId: f.leader.id,
    binding: f.binding,
  })
  let team = await assignedTask(f)
  const receipt = await f.service.dispatchTask({
    teamId: team.id,
    expectedRevision: team.revision,
    taskId: team.tasks[0].id,
  })
  const port = f.service.forSession(receipt.session.id)
  expect((await port.get()).id).toBe(team.id)
  await expect(
    port.updateRules({ expectedRevision: receipt.team.revision, rules: 'Escalation' })
  ).rejects.toMatchObject({ code: 'FORBIDDEN' })
  await expect(
    port.submitTaskResult({
      expectedRevision: receipt.team.revision,
      taskId: team.tasks[0].id,
      inputMessageId: randomUUID(),
      summary: 'Forged result',
      artifacts: [],
    })
  ).rejects.toMatchObject({ code: 'FORBIDDEN' })
  expect((await f.service.get({ teamId: other.id })).rules).toBe('')
  team = await f.service.createTask({
    teamId: team.id,
    expectedRevision: receipt.team.revision,
    title: 'Leader project task',
    description: 'Leader temporarily works as the assigned Person.',
    acceptanceCriteria: 'Produces result.',
    assigneePersonId: f.leader.id,
    dependsOnTaskIds: [],
    inputRefs: [],
  })
  const leaderTask = await f.service.dispatchTask({
    teamId: team.id,
    expectedRevision: team.revision,
    taskId: team.tasks[1].id,
  })
  await expect(
    f.service.forSession(leaderTask.session.id).updateRules({
      expectedRevision: leaderTask.team.revision,
      rules: 'Same Person is not the Leader session.',
    })
  ).rejects.toMatchObject({ code: 'FORBIDDEN' })
})

test('accepted targets outlive source cancellation while explicit cancellation uses the execution port', async () => {
  const f = await fixture()
  const team = await assignedTask(f)
  const source = new AbortController()
  const receipt = await f.service.dispatchTask(
    {
      teamId: team.id,
      expectedRevision: team.revision,
      taskId: team.tasks[0].id,
    },
    source.signal
  )
  source.abort()
  expect(f.executions[0].signal.aborted).toBe(false)
  const archived = await f.service.archive({
    teamId: team.id,
    expectedRevision: receipt.team.revision,
    archived: true,
  })
  expect(archived.archivedAt).not.toBeNull()
  const restored = await f.service.archive({
    teamId: team.id,
    expectedRevision: archived.revision,
    archived: false,
  })
  await f.service.cancelTask({
    teamId: team.id,
    expectedRevision: restored.revision,
    taskId: team.tasks[0].id,
  })
  await f.service.waitForSettlements()
  const cancelled = await f.service.get({ teamId: team.id })
  expect(f.cancelled).toEqual([receipt.session.id])
  expect(cancelled.tasks[0]).toMatchObject({
    phase: 'cancelled',
    dispatches: [{ settled: { status: 'cancelled' } }],
  })
})

test('cancelled admission records its real result and does not retry the input', async () => {
  const entered = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const f = await fixture({
    admit: async () => {
      entered.resolve()
      await release.promise
    },
  })
  const team = await assignedTask(f)
  const source = new AbortController()
  const submitting = f.service.dispatchTask(
    {
      teamId: team.id,
      expectedRevision: team.revision,
      taskId: team.tasks[0].id,
    },
    source.signal
  )
  await entered.promise
  source.abort()
  release.resolve()
  await expect(submitting).rejects.toBeDefined()
  const saved = await f.service.get({ teamId: team.id })
  expect(saved.tasks[0].dispatches[0].settled?.status).toBe('cancelled')
  expect(f.executions).toHaveLength(1)
  expect(f.outcomes.size).toBe(0)
})

test('startup recovery marks unknown dispatches interrupted without redispatching', async () => {
  const f = await fixture()
  const team = await assignedTask(f)
  const receipt = await f.service.dispatchTask({
    teamId: team.id,
    expectedRevision: team.revision,
    taskId: team.tasks[0].id,
  })
  await f.service.recoverInterrupted()
  expect((await f.service.get({ teamId: team.id })).tasks[0].dispatches[0].settled).toBeNull()
  const reopened = new TeamService(f.configuration)
  services.push(reopened)
  await reopened.recoverInterrupted()
  expect((await reopened.get({ teamId: team.id })).tasks[0].dispatches[0].settled?.status).toBe(
    'interrupted'
  )
  expect(f.executions).toHaveLength(1)
  f.outcomes.get(receipt.inputMessageId)!.resolve({ status: 'completed', reason: null })
  await f.service.waitForSettlements()
  expect((await reopened.get({ teamId: team.id })).tasks[0].dispatches[0].settled?.status).toBe(
    'interrupted'
  )
})

test('account changes revoke queued Team writes and retain the original aggregate', async () => {
  const f = await fixture()
  const writing = f.service.updateRules({
    teamId: f.team.id,
    expectedRevision: f.team.revision,
    rules: 'Must not appear after revocation.',
  })
  f.switchAccount('account-two')
  await expect(writing).rejects.toMatchObject({ code: 'AUTH' })
  expect(await f.service.catalog()).toEqual({ teams: [] })
  f.switchAccount('account-one')
  expect((await f.service.get({ teamId: f.team.id })).rules).toBe('')
})

test('running assignees can submit a result but failed execution cannot pass acceptance', async () => {
  const f = await fixture()
  const team = await assignedTask(f)
  const receipt = await f.service.dispatchTask({
    teamId: team.id,
    expectedRevision: team.revision,
    taskId: team.tasks[0].id,
  })
  const submitted = await f.service.forSession(receipt.session.id).submitTaskResult({
    expectedRevision: receipt.team.revision,
    taskId: team.tasks[0].id,
    inputMessageId: receipt.inputMessageId,
    summary: 'Candidate output awaiting execution checks.',
    artifacts: [{ kind: 'url', label: 'Preview', url: 'https://example.com/preview' }],
  })
  expect(submitted.tasks[0].phase).toBe('open')
  expect(submitted.tasks[0].result?.summary).toBe('Candidate output awaiting execution checks.')
  f.outcomes
    .get(receipt.inputMessageId)!
    .resolve({ status: 'failed', reason: 'Verification failed.' })
  await f.service.waitForSettlements()
  const failed = await f.service.get({ teamId: team.id })
  expect(failed.tasks[0].phase).toBe('open')
  expect(failed.tasks[0].result).not.toBeNull()
  await expect(
    f.service.reviewTask({
      teamId: team.id,
      expectedRevision: failed.revision,
      taskId: team.tasks[0].id,
      decision: 'accept',
      reason: 'Cannot accept a failed run.',
    })
  ).rejects.toMatchObject({ code: 'CONFLICT' })
})

test('shutdown draining includes rejected admissions and reports settlement persistence failures', async () => {
  const entered = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const f = await fixture({
    admit: async () => {
      entered.resolve()
      await release.promise
    },
  })
  const team = await assignedTask(f)
  const source = new AbortController()
  const dispatch = f.service.dispatchTask(
    {
      teamId: team.id,
      expectedRevision: team.revision,
      taskId: team.tasks[0].id,
    },
    source.signal
  )
  await entered.promise
  let drained = false
  const draining = f.service.waitForSettlements().then(() => {
    drained = true
  })
  await Promise.resolve()
  expect(drained).toBe(false)
  source.abort()
  release.resolve()
  await expect(dispatch).rejects.toBeDefined()
  await draining
  expect((await f.service.get({ teamId: team.id })).tasks[0].dispatches[0].settled?.status).toBe(
    'cancelled'
  )

  const failing = new TeamService({
    ...f.configuration,
    store: {
      list: f.store.list.bind(f.store),
      create: f.store.create.bind(f.store),
      update: async (account, teamId, revision, change, assertCurrent) => {
        if (revision === null) throw new TypeError('Settlement storage unavailable')
        return f.store.update(account, teamId, revision, change, assertCurrent)
      },
    },
  })
  services.push(failing)
  const current = await f.service.get({ teamId: team.id })
  const receipt = await failing.dispatchTask({
    teamId: team.id,
    expectedRevision: current.revision,
    taskId: team.tasks[0].id,
  })
  f.outcomes.get(receipt.inputMessageId)!.resolve({ status: 'completed', reason: null })
  await expect(failing.waitForSettlements()).rejects.toMatchObject({
    message: 'Settlement storage unavailable',
  })
  expect((await f.service.get({ teamId: team.id })).tasks[0].dispatches.at(-1)?.settled).toBeNull()
})

test('Leader waits for the specified dispatch to settle on disk without following a later retry', async () => {
  const f = await fixture()
  const team = await assignedTask(f)
  const receipt = await f.service.dispatchTask({
    teamId: team.id,
    expectedRevision: team.revision,
    taskId: team.tasks[0].id,
  })
  const leader = f.service.forSession(team.leaderSessionId)
  const input = { taskId: team.tasks[0].id, inputMessageId: receipt.inputMessageId }
  let returned = false
  const waiting = leader.waitForTask(input, new AbortController().signal).then((settled) => {
    returned = true
    return settled
  })
  // 同一存储队列的后续读取结束后，等待仍必须由真实运行结算解除。
  await f.service.get({ teamId: team.id })
  expect(returned).toBe(false)
  f.outcomes.get(receipt.inputMessageId)!.resolve({ status: 'completed', reason: null })
  const settled = await waiting
  expect(settled.tasks[0].dispatches[0].settled?.status).toBe('completed')
  const persisted = await new TeamStore(f.root).list('account-one', () => {})
  expect(persisted[0].revision).toBe(settled.revision)
  expect(persisted[0].tasks[0].dispatches[0].settled).toEqual(
    settled.tasks[0].dispatches[0].settled
  )
  const retry = await f.service.dispatchTask({
    teamId: team.id,
    expectedRevision: settled.revision,
    taskId: team.tasks[0].id,
  })
  const historical = await leader.waitForTask(input, new AbortController().signal)
  expect(historical.tasks[0].dispatches[0].settled?.status).toBe('completed')
  expect(historical.tasks[0].dispatches[1]).toMatchObject({
    inputMessageId: retry.inputMessageId,
    settled: null,
  })
})

test('cancelling Leader wait leaves the accepted target running and its settlement intact', async () => {
  const f = await fixture()
  const team = await assignedTask(f)
  const receipt = await f.service.dispatchTask({
    teamId: team.id,
    expectedRevision: team.revision,
    taskId: team.tasks[0].id,
  })
  const source = new AbortController()
  const waiting = f.service.forSession(team.leaderSessionId).waitForTask(
    {
      taskId: team.tasks[0].id,
      inputMessageId: receipt.inputMessageId,
    },
    source.signal
  )
  await f.service.get({ teamId: team.id })
  source.abort()
  await expect(waiting).rejects.toBeDefined()
  expect(f.executions[0].signal.aborted).toBe(false)
  expect(f.cancelled).toEqual([])
  f.outcomes.get(receipt.inputMessageId)!.resolve({ status: 'completed', reason: null })
  await f.service.waitForSettlements()
  expect((await f.service.get({ teamId: team.id })).tasks[0].dispatches[0].settled?.status).toBe(
    'completed'
  )
})

test('task members cannot wait through the canonical Leader organization port', async () => {
  const f = await fixture()
  const team = await assignedTask(f)
  const receipt = await f.service.dispatchTask({
    teamId: team.id,
    expectedRevision: team.revision,
    taskId: team.tasks[0].id,
  })
  await expect(
    f.service.forSession(receipt.session.id).waitForTask(
      {
        taskId: team.tasks[0].id,
        inputMessageId: receipt.inputMessageId,
      },
      new AbortController().signal
    )
  ).rejects.toMatchObject({ code: 'FORBIDDEN' })
})
