import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
  BundledDesktopModMainTrustPolicy,
  createDesktopModContributedPublicCapabilityResolver,
  createDesktopModMainCapabilities,
  createDesktopModMainIpcAdapters,
  defineDesktopModMainContribution,
} from '../../../../../src/mods/mainRegistry'

const EmptyAxes = {
  services: [],
  lifecycle: [],
  kernelModules: [],
  capabilities: [],
} as const

void describe('Desktop Mod main registry', () => {
  void test('rejects cross-Mod registration id collisions', () => {
    const contribution = (modId: string) =>
      defineDesktopModMainContribution({
        modId,
        trust: 'bundled-official',
        ...EmptyAxes,
        ipc: [{ id: 'shared.ipc', create: () => null }],
      })

    assert.throws(
      () =>
        createDesktopModMainIpcAdapters({
          contributions: [contribution('velaros.one'), contribution('velaros.two')],
          services: {} as never,
          trustPolicy: BundledDesktopModMainTrustPolicy,
        }),
      /同时由 velaros\.one 与 velaros\.two 注册/u
    )
  })

  void test('does not execute local-dev main code under the bundled trust policy', () => {
    let executed = false
    const contribution = defineDesktopModMainContribution({
      modId: 'velaros.local-dev',
      trust: 'local-dev',
      ...EmptyAxes,
      ipc: [
        {
          id: 'local.ipc',
          create: () => {
            executed = true
            return null
          },
        },
      ],
    })

    assert.deepEqual(
      createDesktopModMainIpcAdapters({
        contributions: [contribution],
        services: {} as never,
        trustPolicy: BundledDesktopModMainTrustPolicy,
      }),
      []
    )
    assert.equal(executed, false)
  })

  void test('lowers callable capability registrations into the one Kernel module host', () => {
    const contribution = defineDesktopModMainContribution({
      modId: 'velaros.capability-test',
      trust: 'bundled-official',
      services: [],
      ipc: [],
      lifecycle: [],
      kernelModules: [],
      capabilities: [
        {
          id: 'velaros.test.echo',
          version: '1.0.0',
          permissions: ['test:echo'],
          create: () => ({
            getOperationMetadata: () => ({ permissions: ['test:echo'] }),
            invoke: (_operation, _scope, input) => input,
          }),
        },
      ],
    })

    const modules = createDesktopModMainCapabilities({
      contributions: [contribution],
      services: {} as never,
      trustPolicy: BundledDesktopModMainTrustPolicy,
    })

    assert.equal(modules.length, 1)
    assert.equal(modules[0]?.manifest.id, 'velaros.capability-test.capability.velaros.test.echo')
    assert.deepEqual(modules[0]?.manifest.provides, [{ id: 'velaros.test.echo', version: '1.0.0' }])
    assert.deepEqual(modules[0]?.manifest.permissions, ['test:echo'])
  })

  void test('publishes only explicitly declared renderer operations to the owning Mod', () => {
    const contribution = defineDesktopModMainContribution({
      modId: 'velaros.owner',
      trust: 'bundled-official',
      services: [],
      ipc: [],
      lifecycle: [],
      kernelModules: [],
      capabilities: [
        {
          id: 'velaros.owner.store',
          version: '1.0.0',
          permissions: [],
          rendererOperations: ['load', 'save'],
          create: () => ({
            getOperationMetadata: () => ({ permissions: [] }),
            invoke: () => null,
          }),
        },
      ],
    })
    const resolve = createDesktopModContributedPublicCapabilityResolver({
      contributions: [contribution],
      trustPolicy: BundledDesktopModMainTrustPolicy,
    })

    assert.deepEqual(resolve('velaros.owner.store', 'load'), { ownerModId: 'velaros.owner' })
    assert.deepEqual(resolve('velaros.owner.store', 'save'), { ownerModId: 'velaros.owner' })
    assert.equal(resolve('velaros.owner.store', 'delete'), null)
    assert.equal(resolve('velaros.other', 'load'), null)
  })
})
