/**
 * @test-meta
 * title: Workspace Crew browser lease coordinator
 * summary: 主进程 · Crew Runtime：验证浏览器资源仲裁不让后台 lane 抢前台 WebView，并复用用户 idle 边界。
 * area: main
 */
import '../../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { WorkspaceCrewBrowserLeaseCoordinator } from '../../../../main/workspace/crew/WorkspaceCrewBrowserLease'

test('WorkspaceCrewBrowserLeaseCoordinator waits for user idle before foreground model actions', async () => {
  const calls: string[] = []
  const coordinator = new WorkspaceCrewBrowserLeaseCoordinator({
    activityCoordinator: {
      waitForUserIdle: async (sessionId) => {
        calls.push(`idle:${sessionId}`)
        return { waited: true, waitedMs: 120 }
      },
      withModelAction: async (sessionId, action) => {
        calls.push(`model:${sessionId}`)
        return action()
      },
    },
  })

  const lease = await coordinator.acquireBrowserLease({
    parentCrewSessionId: 'crew-session',
    instanceId: 'browser-instance',
    laneSourceSessionId: 'crew-session:lane:browser',
    driverKind: 'foreground',
    background: false,
    waitForUserIdle: true,
  })
  const result = await lease.runWithModelAction(async () => 'done')

  assert.equal(result, 'done')
  assert.deepEqual(calls, ['idle:crew-session', 'model:crew-session'])
  assert.equal(coordinator.buildSnapshot().foregroundLease?.instanceId, 'browser-instance')

  lease.release()
  assert.equal(coordinator.buildSnapshot().foregroundLease, null)
})

test('WorkspaceCrewBrowserLeaseCoordinator rejects background foreground WebView steals', async () => {
  const coordinator = new WorkspaceCrewBrowserLeaseCoordinator()
  const request = coordinator.requestForegroundYield({
    parentCrewSessionId: 'crew-session',
    instanceId: 'browser-background',
    laneSourceSessionId: 'crew-session:lane:browser-background',
    reason: 'background task needs foreground confirmation',
  })

  await assert.rejects(
    () =>
      coordinator.acquireBrowserLease({
        parentCrewSessionId: 'crew-session',
        instanceId: 'browser-background',
        laneSourceSessionId: 'crew-session:lane:browser-background',
        driverKind: 'foreground',
        background: true,
      }),
    /后台 browser 任务不能抢前台 WebView/
  )

  assert.deepEqual(coordinator.buildSnapshot().foregroundYieldRequests.map((entry) => entry.requestId), [
    request.requestId,
  ])
})

test('WorkspaceCrewBrowserLeaseCoordinator limits external browser pool and returns capability handles', async () => {
  const coordinator = new WorkspaceCrewBrowserLeaseCoordinator({
    maxExternalDrivers: 1,
    createCapabilityHandle: (leaseId) => `capability:${leaseId}`,
  })

  const lease = await coordinator.acquireBrowserLease({
    parentCrewSessionId: 'crew-session',
    instanceId: 'browser-background',
    laneSourceSessionId: 'crew-session:lane:browser-background',
    driverKind: 'external',
    background: true,
    needsCookieCapability: true,
  })

  assert.equal(lease.capabilityHandle, `capability:${lease.leaseId}`)
  assert.equal(coordinator.buildSnapshot().externalLeaseCount, 1)

  await assert.rejects(
    () =>
      coordinator.acquireBrowserLease({
        parentCrewSessionId: 'crew-session',
        instanceId: 'browser-other',
        laneSourceSessionId: 'crew-session:lane:browser-other',
        driverKind: 'external',
        background: true,
      }),
    /external browser pool/
  )

  lease.release()
  assert.equal(coordinator.buildSnapshot().externalLeaseCount, 0)
})
