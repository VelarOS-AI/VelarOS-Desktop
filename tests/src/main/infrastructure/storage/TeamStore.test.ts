import { createHash, randomUUID } from 'node:crypto'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { Team, TeamTask } from '@velaros/ipc'
import { afterEach, expect, test } from 'bun:test'

import { TeamSchema } from '../../../../../src/main/domain/rules/TeamRules'
import { TeamStore } from '../../../../../src/main/infrastructure/storage/TeamStore'

const roots: string[] = []

afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

function teamSnapshot(): Team {
  const id = randomUUID()
  const leaderPersonId = randomUUID()
  const leaderSessionId = randomUUID()
  const binding = { space: 'system', workspaceRoot: null, browserSiteUrl: null }
  return {
    id,
    name: 'Team',
    rules: '',
    binding,
    leaderPersonId,
    leaderSessionId,
    members: [{ personId: leaderPersonId, responsibility: 'Coordinate work' }],
    tasks: [],
    sessions: [
      {
        id: leaderSessionId,
        teamId: id,
        personId: leaderPersonId,
        taskId: null,
        purpose: 'leader',
        binding: { ...binding },
        createdAt: 1,
      },
    ],
    archivedAt: null,
    revision: 1,
    createdAt: 1,
    updatedAt: 1,
  }
}

function taskSnapshot(): TeamTask {
  return {
    id: randomUUID(),
    title: 'Task',
    description: 'Work to do',
    acceptanceCriteria: 'Verified output',
    assigneePersonId: null,
    dependsOnTaskIds: [],
    inputRefs: [],
    phase: 'open',
    dispatches: [],
    result: null,
    review: null,
    createdAt: 1,
    updatedAt: 1,
  }
}

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'velaros-team-store-'))
  roots.push(root)
  const account = 'account/../../private'
  const accountHash = createHash('sha256').update(account).digest('hex')
  const file = join(root, accountHash, 'teams.json')
  const store = new TeamStore(root)
  const team = await store.create(account, teamSnapshot(), () => {})
  return { root, account, accountHash, file, store, team }
}

test('account directories are hashed and concurrent writes preserve revisions and independent Teams', async () => {
  const f = await fixture()
  await Promise.all([
    f.store.create(f.account, teamSnapshot(), () => {}),
    f.store.create(f.account, teamSnapshot(), () => {}),
  ])
  expect(await readdir(f.root)).toEqual([f.accountHash])
  expect(await f.store.list(f.account, () => {})).toHaveLength(3)
  expect(await f.store.list('other-account', () => {})).toEqual([])
  const results = await Promise.allSettled([
    f.store.update(
      f.account,
      f.team.id,
      1,
      (team) => {
        team.rules = 'First'
      },
      () => {}
    ),
    f.store.update(
      f.account,
      f.team.id,
      1,
      (team) => {
        team.rules = 'Stale'
      },
      () => {}
    ),
  ])
  expect(results.map((result) => result.status)).toEqual(['fulfilled', 'rejected'])
  const reopened = new TeamStore(f.root)
  expect((await reopened.list(f.account, () => {}))[0]).toMatchObject({
    rules: 'First',
    revision: 2,
  })
})

test('canonical session identity and resource snapshots cannot be changed by later organization commands', async () => {
  const f = await fixture()
  const before = await readFile(f.file, 'utf8')
  await expect(
    f.store.update(
      f.account,
      f.team.id,
      1,
      (team) => {
        team.sessions[0].personId = randomUUID()
      },
      () => {}
    )
  ).rejects.toMatchObject({ code: 'CONFLICT' })
  await expect(
    f.store.update(
      f.account,
      f.team.id,
      1,
      (team) => {
        team.sessions[0].binding.space = 'browser'
        team.sessions[0].binding.browserSiteUrl = 'https://example.com'
      },
      () => {}
    )
  ).rejects.toMatchObject({ code: 'CONFLICT' })
  expect(await readFile(f.file, 'utf8')).toBe(before)
})

test('invalid JSON, account mismatch and contradictory ownership reject reads and preserve original bytes', async () => {
  const f = await fixture()
  const valid = JSON.parse(await readFile(f.file, 'utf8')) as {
    version: number
    accountHash: string
    teams: Team[]
  }
  const wrongLeader = structuredClone(valid)
  wrongLeader.teams[0].leaderPersonId = randomUUID()
  const duplicateSession = structuredClone(valid)
  duplicateSession.teams.push({ ...teamSnapshot(), sessions: valid.teams[0].sessions })
  for (const raw of [
    '{broken',
    JSON.stringify({ ...valid, accountHash: '0'.repeat(64) }),
    JSON.stringify(wrongLeader),
    JSON.stringify(duplicateSession),
  ]) {
    await writeFile(f.file, raw)
    await expect(f.store.list(f.account, () => {})).rejects.toMatchObject({
      code: 'STORAGE_READ_FAILED',
    })
    await expect(f.store.create(f.account, teamSnapshot(), () => {})).rejects.toMatchObject({
      code: 'STORAGE_READ_FAILED',
    })
    expect(await readFile(f.file, 'utf8')).toBe(raw)
  }
})

test('stored dependency cycles and review without real execution results are invalid', () => {
  const team = teamSnapshot()
  const first = taskSnapshot()
  const second = taskSnapshot()
  first.dependsOnTaskIds = [second.id]
  second.dependsOnTaskIds = [first.id]
  team.tasks = [first, second]
  expect(TeamSchema.safeParse(team).success).toBe(false)
  second.dependsOnTaskIds = []
  expect(TeamSchema.safeParse(team).success).toBe(true)
  first.phase = 'review'
  expect(TeamSchema.safeParse(team).success).toBe(false)
})
