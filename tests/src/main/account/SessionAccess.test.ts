import assert from 'node:assert/strict'
import { test } from 'node:test'

import { createSessionAccess } from '../../../../src/main/application/runtime/SessionAccess'

void test('local execution works signed out and is revoked when account identity changes', () => {
  const access = createSessionAccess()
  const local = access.createExecutionLease()
  local.assertCurrent()
  assert.throws(() => access.createLease())
  access.setAuthenticated(true)
  assert.throws(() => local.assertCurrent())
  access.setAuthenticated(false)
  assert.throws(() => local.assertCurrent())
  access.createExecutionLease().assertCurrent()
})

void test('a lease survives account refresh but cannot cross logout and a new login', () => {
  const access = createSessionAccess()
  assert.throws(() => access.createLease())
  access.setAuthenticated(true)
  const lease = access.createLease()
  const revision = access.revision
  access.setAuthenticated(true)
  assert.equal(access.revision, revision)
  lease.assertCurrent()
  access.setAuthenticated(false)
  access.setAuthenticated(true)
  assert.throws(() => lease.assertCurrent())
  access.createLease().assertCurrent()
})

void test('new subscriptions and later notifications retain outstanding logout cleanup', async () => {
  const access = createSessionAccess()
  const cleanup = Promise.withResolvers<void>()
  access.setAuthenticated(true)
  access.subscribe((authenticated) => {
    if (!authenticated) return cleanup.promise
  })
  access.setAuthenticated(false)
  // 新订阅和登录完成都不能覆盖正在回收的旧账户任务。
  const unsubscribe = access.subscribe(() => undefined)
  access.setAuthenticated(true)
  unsubscribe()
  let done = false
  const settled = access.waitForTransition().then(() => {
    done = true
  })
  await new Promise<void>((resolve) => setImmediate(resolve))
  assert.equal(done, false)
  cleanup.resolve()
  await settled
  assert.equal(done, true)
})

void test('a failing listener cannot prevent remaining listeners or account cleanup', async () => {
  const access = createSessionAccess()
  const calls: boolean[] = []
  access.subscribe(() => {
    throw new Error('listener failed')
  })
  access.subscribe((authenticated) => {
    calls.push(authenticated)
  })
  access.setAuthenticated(true)
  await access.waitForTransition()
  assert.deepEqual(calls, [false, true])
})

void test('reentrant account changes preserve the revision of each notification', async () => {
  const access = createSessionAccess()
  const revisions: Array<[boolean, number]> = []
  access.subscribe((authenticated) => {
    if (authenticated) access.setAuthenticated(false)
  })
  access.subscribe((authenticated, revision) => {
    revisions.push([authenticated, revision])
  })
  access.setAuthenticated(true)
  await access.waitForTransition()
  assert.deepEqual(revisions, [
    [false, 0],
    [false, 2],
    [true, 1],
  ])
  assert.equal(access.authenticated, false)
})
