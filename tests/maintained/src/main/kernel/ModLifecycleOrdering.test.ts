import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import JSZip from 'jszip'

import type { AgentModPackDescriptorLike } from '@velaros-ai/agent'
import { DesktopAgentModRuntime } from '@main/kernel/AgentModRuntime'
import { DesktopModService } from '@main/kernel/ModService'
import { invokeModCapability } from '@main/kernel/ModCapabilityBroker'
import {
  DesktopAgentModPackStore,
  type DesktopAgentModPackRecord,
} from '@main/kernel/storage/AgentModPackStore'

function gate() {
  let resolve!: () => void
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

class PackStore extends DesktopAgentModPackStore {
  enabled = false
  constructor() {
    super('/unused', '/unused/registry.json')
  }
  override async setEnabled(_id: string, enabled: boolean): Promise<boolean> {
    this.enabled = enabled
    return true
  }
  override async list(): Promise<DesktopAgentModPackRecord[]> {
    return [
      {
        id: 'test.lifecycle',
        kind: 'user',
        version: '1.0.0',
        displayName: 'Lifecycle',
        description: '',
        publisher: '',
        enabled: this.enabled,
        permissions: [],
        defaultEnabled: false,
        optional: true,
        provides: [],
        hasAgentSection: true,
        specifier: '/unused',
        trust: 'local-dev',
        ui: null,
      },
    ]
  }
  override async installStagedPack(_directory: string): Promise<DesktopAgentModPackRecord> {
    const pack = (await this.list())[0]
    assert.ok(pack)
    return pack
  }
  override async rollback(_id: string): Promise<DesktopAgentModPackRecord> {
    return this.installStagedPack('/unused')
  }
}

class Runtime extends DesktopAgentModRuntime {
  active = false
  override isModActive(_id: string): boolean {
    return this.active
  }
  readonly entered = gate()
  readonly release = gate()
  constructor() {
    super({
      versions: { velarosVersion: '1.0.0', agentApiVersion: '1.0.0', shellVersion: '1.0.0' },
      reader: { readManifest: async () => null, loadBindings: async () => ({}) },
    })
  }
  override async activatePack(_pack: AgentModPackDescriptorLike): Promise<boolean> {
    this.entered.resolve()
    await this.release.promise
    this.active = true
    return true
  }
  override deactivate(_id: string): boolean {
    const previous = this.active
    this.active = false
    return previous
  }
}

void test('a later disable remains final when enable is still loading bindings', async () => {
  const store = new PackStore()
  const runtime = new Runtime()
  const events: string[] = []
  const service = new DesktopModService(
    store,
    runtime,
    {
      listGrantsForMod: () => [],
      revoke: async () => false,
      replaceGrantsForMod: async () => undefined,
    },
    {
      onActivated: () => {
        events.push('active')
      },
      onDisabled: () => {
        events.push('disabled')
      },
    }
  )
  const enable = service.setEnabled('test.lifecycle', true)
  await runtime.entered.promise
  const disable = service.setEnabled('test.lifecycle', false)
  for (let tick = 0; tick < 8; tick++) await Promise.resolve()
  runtime.release.resolve()
  await Promise.all([enable, disable])
  assert.equal(store.enabled, false)
  assert.equal(runtime.active, false)
  assert.deepEqual(events, ['active', 'disabled'])
})

void test('a caller lease and pending approval stay cancelled after disabling and enabling the Mod', async () => {
  const store = new PackStore()
  store.enabled = true
  const runtime = new Runtime()
  runtime.active = true
  runtime.release.resolve()
  const service = new DesktopModService(store, runtime, {
    listGrantsForMod: () => [],
    revoke: async () => false,
    replaceGrantsForMod: async () => undefined,
  })
  const asking = gate()
  const approved = gate()
  let invoked = 0
  const oldLease = service.acquireCapabilityLease('test.lifecycle')
  assert.ok(oldLease)
  const pending = invokeModCapability(
    {
      modId: 'test.lifecycle',
      contributionId: 'button',
      capabilityId: 'velaros.browser',
      operation: 'close_session',
    },
    {
      acquireOriginLease: (id) => service.acquireCapabilityLease(id),
      acquirePermissionLease: () => ({ isCurrent: () => true }),
      resolveOrigin: async (id) => ({
        active: service.isModActive(id),
        trust: 'local-dev',
        declaredPermissions: ['browser:control'],
      }),
      resolveCapability: () => ({
        getOperationMetadata: () => ({ permissions: ['browser:control'] }),
        invoke: async () => {
          invoked++
          return {}
        },
      }),
      requestPermission: async () => {
        asking.resolve()
        await approved.promise
        return { status: 'granted' }
      },
      audit: () => undefined,
    }
  )
  await asking.promise
  await service.setEnabled('test.lifecycle', false)
  await service.setEnabled('test.lifecycle', true)
  assert.equal(oldLease.isCurrent(), false)
  assert.equal(oldLease.signal.aborted, true)
  assert.equal(service.acquireCapabilityLease('test.lifecycle')?.isCurrent(), true)
  approved.resolve()
  assert.equal((await pending).status, 'denied')
  assert.equal(invoked, 0)
})

void test('a lifecycle failure does not prevent the queued disable from taking effect', async () => {
  const store = new PackStore()
  const runtime = new Runtime()
  const service = new DesktopModService(
    store,
    runtime,
    {
      listGrantsForMod: () => [],
      revoke: async () => false,
      replaceGrantsForMod: async () => undefined,
    },
    {
      onActivated: () => {
        throw new Error('activation hook failed')
      },
    }
  )
  const enable = service.setEnabled('test.lifecycle', true)
  const failed = assert.rejects(enable, /activation hook failed/u)
  await runtime.entered.promise
  const disable = service.setEnabled('test.lifecycle', false)
  runtime.release.resolve()
  await Promise.all([failed, disable])
  assert.equal(store.enabled, false)
  assert.equal(runtime.active, false)
})

void test('managed installation and rollback dispatch the activation lifecycle after contribution loading', async () => {
  const store = new PackStore()
  store.enabled = true
  const runtime = new Runtime()
  runtime.release.resolve()
  const events: string[] = []
  const service = new DesktopModService(
    store,
    runtime,
    {
      listGrantsForMod: () => [],
      revoke: async () => false,
      replaceGrantsForMod: async () => undefined,
    },
    {
      onActivated: (modId) => {
        assert.equal(runtime.active, true)
        events.push(modId)
      },
    }
  )
  await service.installStagedPack('/unused')
  await service.rollback('test.lifecycle')
  assert.deepEqual(events, ['test.lifecycle', 'test.lifecycle'])
})

void test('installing an update as disabled removes the previous active contribution and pauses its owner', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'velaros-mod-disabled-update-'))
  try {
    const archive = join(directory, 'update.velarmod')
    const zip = new JSZip()
    zip.file(
      'velaros.mod.json',
      JSON.stringify({
        module: {
          id: 'test.lifecycle',
          version: '1.0.0',
          apiVersion: 1,
          provides: [],
          requires: [],
          optionalRequires: [],
          permissions: [],
          isolation: 'sidecar',
        },
        agent: {
          id: 'test.lifecycle',
          version: '1.0.0',
          displayName: 'Lifecycle',
          manifestSchemaVersion: 1,
          engines: { velaros: '*', agent: '*' },
          trust: 'local-dev',
          permissions: [],
          contributes: {},
        },
      })
    )
    await writeFile(archive, await zip.generateAsync({ type: 'nodebuffer' }))
    const store = new PackStore()
    store.enabled = true
    const runtime = new Runtime()
    runtime.active = true
    const disabled: string[] = []
    const service = new DesktopModService(
      store,
      runtime,
      {
        listGrantsForMod: () => [],
        revoke: async () => false,
        replaceGrantsForMod: async () => undefined,
      },
      {
        onDisabled: (modId) => {
          disabled.push(modId)
        },
      }
    )
    const scan = await service.scanArchive(archive)
    const result = await service.installScannedArchive({
      scanId: scan.scanId,
      digest: scan.digest,
      trustConfirmed: true,
      grantedPermissions: [],
      enable: false,
    })
    assert.equal(result.pack.enabled, false)
    assert.equal(store.enabled, false)
    assert.equal(runtime.active, false)
    assert.deepEqual(disabled, ['test.lifecycle'])
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
