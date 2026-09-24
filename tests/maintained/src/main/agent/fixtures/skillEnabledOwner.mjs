import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { AgentSkillRepository, FileSkillProvider, SkillFileStore } from '@velaros-ai/agent'
import { mock } from 'bun:test'

const repository = resolve(import.meta.dirname, '../../../../../..')
const handlers = new Map()
const broadcasts = []

// IPC 与 Electron 替身仅驻留本子进程；来源裁决、技能存储和模型目录均运行实际类。
mock.module('electron', () => ({ dialog: {}, shell: {} }))
mock.module(resolve(repository, 'src/main/platform/adapters/ipc/IpcEndpoint.ts'), () => ({
  IpcEndpoint: class {
    register() {
      this.registerHandlers()
    }
    handleResult(channel, handler) {
      handlers.set(channel, handler)
    }
  },
}))
mock.module(resolve(repository, 'src/main/platform/adapters/ipc/IpcTransport.ts'), () => ({
  typedIpc: {
    renderer: { broadcast: (channel, payload) => broadcasts.push({ channel, payload }) },
  },
}))

const { SkillIpc } = await import('../../../../../../src/main/agent/skills/Ipc.ts')
const { ModSkillProvider } =
  await import('../../../../../../src/main/agent/skills/ModSkillProvider.ts')
const { IpcChannel } = await import('../../../../../../packages/ipc/src/index.ts')
const scenario = process.argv[2]
const skillsDir = mkdtempSync(join(tmpdir(), 'velaros-skill-owner-'))
const settings = {}
const modPatches = []
const store = new SkillFileStore({ skillsDir: () => skillsDir })
const contribution = {
  modId: 'fixture.mod',
  key: 'same-id',
  declaration: { name: 'Plugin skill', spaces: ['system'] },
  payload: { id: 'same-id', markdown: 'Plugin body', capabilityScopes: ['system'] },
}
const landingContext = {
  modSettings: {
    read: () => settings,
    patch: (modId, patch) => {
      modPatches.push({ modId, patch })
      Object.assign(settings, patch)
    },
  },
}
const createModProvider = () => {
  const provider = new ModSkillProvider({
    roleIds: ['primary'],
    listLocalSkillIds: () => store.list().map((record) => record.id),
  })
  provider.setContributions([contribution], landingContext)
  return provider
}
const visibleIds = (repository) =>
  repository.listSkillsForRole('primary', [], 'system').map((skill) => skill.id)

try {
  if (scenario !== 'mod-toggle') {
    store.saveContent('---\nname: Local winner\nspaces: [system]\n---\nLocal body', {
      id: 'same-id',
    })
  }
  if (scenario === 'local-reenable') store.setSkillEnabled('same-id', false)
  const modProvider = createModProvider()
  const skillRepository = new AgentSkillRepository([
    modProvider,
    new FileSkillProvider(store, ['primary']),
  ])
  new SkillIpc(store, { subscribe() {} }, modProvider, { listCatalog: () => [] }).register()
  const list = () => handlers.get(IpcChannel.Skill_List)(null, { includeDisabled: true })
  const toggle = (enabled) =>
    handlers.get(IpcChannel.Skill_SetEnabled)(null, { id: 'same-id', enabled })

  assert.equal(list()[0].sourceKind, scenario === 'mod-toggle' ? 'plugin' : 'global')
  if (scenario === 'local-reenable') {
    assert.deepEqual(visibleIds(skillRepository), [])
    assert.equal(toggle(true)[0].enabled, true)
    assert.deepEqual(visibleIds(skillRepository), ['same-id'])
    assert.deepEqual(modPatches, [])
  } else {
    assert.deepEqual(visibleIds(skillRepository), ['same-id'])
    assert.equal(toggle(false)[0].enabled, false)
    assert.deepEqual(visibleIds(skillRepository), [])
    assert.deepEqual(broadcasts.at(-1).payload, [])
    if (scenario === 'local-disable') {
      assert.equal(modProvider.listCatalog()[0].enabled, true)
      assert.deepEqual(modPatches, [])
    } else {
      assert.equal(modPatches.length, 1)
      assert.deepEqual(new SkillFileStore({ skillsDir: () => skillsDir }).list(), [])
    }
    const restoredStore = new SkillFileStore({ skillsDir: () => skillsDir })
    const restoredRepository = new AgentSkillRepository([
      createModProvider(),
      new FileSkillProvider(restoredStore, ['primary']),
    ])
    assert.deepEqual(visibleIds(restoredRepository), [])
    assert.equal(toggle(true)[0].enabled, true)
    assert.deepEqual(visibleIds(skillRepository), ['same-id'])
  }
  process.stdout.write('skill ownership verified\n')
} finally {
  rmSync(skillsDir, { recursive: true, force: true })
}
