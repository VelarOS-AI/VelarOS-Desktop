import {
  createSkillSession,
  type SkillSelection,
  type SkillRecord,
} from '@velaros-ai/capabilities/skills'
import { expect, test } from 'bun:test'

import { ConversationFeatureRefresh } from '../../../../../src/main/application/runtime/ConversationFeatureRefresh'
import type { SessionFeatureHost } from '../../../../../src/main/application/services/FeatureService'

function skill(name: string, generation: string): SkillRecord {
  return {
    manifest: {
      name,
      description: name,
      version: '1.0.0',
      dependencies: {},
      contribution: { packages: [], capabilities: [] },
    },
    generation,
    directory: `/skills/${generation}`,
    installedAt: '2026-01-01',
  }
}
const unused = async (): Promise<never> => {
  throw new Error('unexpected operation')
}
const host: SessionFeatureHost = {
  discover: async () => [],
  list: async () => [],
  load: unused,
  install: unused,
  remove: unused,
  validate: unused,
}
const build = async () => host
const signal = new AbortController().signal
const check = () => {}

async function fixture() {
  const records = [skill('first', '1')]
  const liveLeases = new Set<number>()
  let count = 0
  const registry = {
    list: async () => [...records],
    acquire: async (selection: readonly SkillSelection[] = []) => {
      const id = ++count
      const skills = selection.map((item) => {
        const record = records.find(
          (record) => record.manifest.name === item.name && record.generation === item.generation
        )
        if (!record) throw Error('stale lease')
        return { ...record, grants: item.grants }
      })
      liveLeases.add(id)
      return {
        skills,
        environment: { id: `lease-${id}`, packages: [], skills: [] },
        release: async () => {
          liveLeases.delete(id)
        },
      }
    },
    assertGranted: unused,
    collect: async () => [],
  }
  const open = async () => {
    const session = new ConversationFeatureRefresh(await createSkillSession({ registry }), {
      executionRegistry: registry,
      catalog: async () => [],
      isEnabled: () => true,
    })
    await session.initialize(build, signal)
    return session
  }
  return {
    records,
    liveLeases,
    open,
    get count() {
      return count
    },
  }
}

test('concurrent approvals admit exact targets only and preserve leases and sibling session scope', async () => {
  const f = await fixture()
  const [main, sibling] = await Promise.all([f.open(), f.open()])
  await main.activate('first', signal)
  f.records.push(skill('second', '2'), skill('third', '3'), skill('unrelated', '4'))
  await Promise.all(
    ['2', '3'].map((generation, index) =>
      main.refresh({ id: index ? 'third' : 'second', generation }, signal, build, check, check)
    )
  )
  expect(main.catalog.map((item) => item.manifest.name)).toEqual(['first', 'second', 'third'])
  expect(sibling.catalog.map((item) => item.manifest.name)).toEqual(['first'])
  const target = { id: 'second', generation: '2' }
  expect(main.status(target, () => true)).toBe('ready')
  expect(sibling.status(target, () => true)).toBe('enabled')
  expect(main.skills.map((item) => item.manifest.name)).toEqual(['first'])
  const count = f.count
  await main.refresh({ id: 'second', generation: '2' }, signal, build, check, check)
  expect(f.count).toBe(count)
  expect(f.liveLeases.size).toBe(count)
  await main.release()
  expect(f.liveLeases.size).toBe(1)
  await sibling.release()
  expect(f.liveLeases.size).toBe(0)
})

test('an admitted host feature needs every declared session port before reporting ready', async () => {
  const f = await fixture()
  const browser = skill('browser', 'v1')
  f.records.push({
    ...browser,
    manifest: {
      ...browser.manifest,
      contribution: {
        ...browser.manifest.contribution,
        hostCapabilities: ['velaros:browser', 'velaros:cdp'],
      },
    },
  })
  const session = await f.open()
  const target = { id: 'browser', generation: 'v1' }
  expect(session.status(target, (name) => name === 'velaros:browser')).toBe('next-run')
  expect(session.status(target, () => true)).toBe('ready')
  await session.release()
})

test('cancelled, replaced, and unregistered candidate contracts never publish a staged snapshot', async () => {
  const f = await fixture()
  const current = await f.open()
  f.records.push(skill('new', '2'))
  const target = { id: 'new', generation: '2' }
  const cancel = new AbortController()
  await expect(
    current.refresh(
      target,
      cancel.signal,
      async () => {
        cancel.abort()
        return host
      },
      check,
      check
    )
  ).rejects.toThrow()
  await expect(
    current.refresh(target, signal, build, check, () => {
      throw Error('new Kernel contract')
    })
  ).rejects.toThrow('new Kernel contract')
  await expect(
    current.refresh(
      target,
      signal,
      async () => {
        f.records[1] = skill('new', '3')
        return host
      },
      check,
      check
    )
  ).rejects.toThrow('installation changed')
  await expect(
    current.refresh({ id: 'new', generation: null }, signal, build, check, check)
  ).rejects.toThrow('installation changed')
  expect(current.catalog.map((item) => item.manifest.name)).toEqual(['first'])
  expect(f.liveLeases.size).toBe(1)
  await current.release()
  expect(f.liveLeases.size).toBe(0)
})

test('revocation drops active packages and cannot retarget the old name to a replacement generation', async () => {
  const f = await fixture()
  const current = await f.open()
  await current.activate('first', signal)
  f.records[0] = skill('first', 'replacement')
  const lease = await current.acquireRuntime(signal)
  expect(lease.environment.skills).toEqual([])
  expect(current.status({ id: 'first', generation: 'replacement' }, () => true)).toBe('next-run')
  await expect(current.activate('first', signal)).rejects.toMatchObject({ code: 'CONFLICT' })
  await expect(
    current.refresh({ id: 'first', generation: 'replacement' }, signal, build, check, check)
  ).rejects.toThrow('installation changed')
  await current.release()
  expect(f.liveLeases.size).toBe(0)
})
