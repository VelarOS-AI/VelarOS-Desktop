import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { describe, test } from 'node:test'

import { SessionPermissionService, type PermissionSession, type SessionPermissionRequestHandler } from '@main/platform/application/services/SessionPermissionService'
import { BrowserWebviewPartitions } from '@mods/browser/shared/browserWebviewPartition'

interface CapturedHandlers {
  permissionRequest: Nullable<
    Parameters<PermissionSession['setPermissionRequestHandler']>[0]
  >
  permissionCheck: Nullable<
    Parameters<PermissionSession['setPermissionCheckHandler']>[0]
  >
  devicePermission: Nullable<
    Parameters<PermissionSession['setDevicePermissionHandler']>[0]
  >
}

function installOnFakePartitions(): Map<string, CapturedHandlers> {
  const captured = new Map<string, CapturedHandlers>()
  const service = new SessionPermissionService({ admitRendererPermission: () => false })
  for (const partition of BrowserWebviewPartitions) {
    const handlers: CapturedHandlers = {
      permissionRequest: null,
      permissionCheck: null,
      devicePermission: null,
    }
    captured.set(partition, handlers)
    service.installBrowserSession({
      setPermissionRequestHandler: (handler) => {
        handlers.permissionRequest = handler
      },
      setPermissionCheckHandler: (handler) => {
        handlers.permissionCheck = handler
      },
      setDevicePermissionHandler: (handler) => {
        handlers.devicePermission = handler
      },
    })
  }
  return captured
}

void describe('webview partition permission policy', () => {
  // 不变量测试：这条比修复本身更重要——新增一个 webview 分区却没给它配安全策略，必须红。
  void test('installs every permission handler on every registered browser partition', () => {
    const captured = installOnFakePartitions()

    assert.ok(BrowserWebviewPartitions.length > 0)
    assert.deepEqual([...captured.keys()].sort(), [...BrowserWebviewPartitions].sort())
    for (const [partition, handlers] of captured) {
      assert.ok(handlers.permissionRequest, `${partition} 缺少权限请求处理器`)
      assert.ok(handlers.permissionCheck, `${partition} 缺少权限检查处理器`)
      assert.ok(handlers.devicePermission, `${partition} 缺少设备权限处理器`)
    }
  })

  void test('denies sensitive permission checks and keeps pure interaction ones', () => {
    const handlers = [...installOnFakePartitions().values()]

    for (const { permissionCheck } of handlers) {
      assert.ok(permissionCheck)
      const check = (permission: string): boolean =>
        (permissionCheck as (...args: unknown[]) => boolean)(
          null,
          permission,
          'https://example.com',
          {}
        )

      for (const permission of [
        'media',
        'geolocation',
        'notifications',
        'clipboard-read',
        'hid',
        'serial',
        'usb',
      ]) {
        assert.equal(check(permission), false, `${permission} 不该被静默放行`)
      }
      assert.equal(check('fullscreen'), true)
      assert.equal(check('pointerLock'), true)
      assert.equal(check('clipboard-sanitized-write'), true)
    }
  })

  void test('rejects usb/hid/serial device access on every browser partition', () => {
    for (const { devicePermission } of installOnFakePartitions().values()) {
      assert.ok(devicePermission)
      assert.equal(
        (devicePermission as (...args: unknown[]) => boolean)({
          deviceType: 'hid',
          origin: 'https://example.com',
          device: {},
        }),
        false
      )
    }
  })

  // 「新建一个分区」不可能绕开登记处：持久分区名只允许在 browserWebviewPartition.ts 里出现，
  // 任何地方再手写一个 'persist:xxx' 都会红，逼着新分区走同一条装策略的路径。
  void test('keeps persistent partition names declared only in the shared registry', () => {
    const sourceRoot = resolve(import.meta.dirname, '../../../../../src')
    const registryFile = join(sourceRoot, 'mods/browser/shared/browserWebviewPartition.ts')
    const offenders: string[] = []

    const visit = (directory: string): void => {
      for (const entry of readdirSync(directory, { withFileTypes: true })) {
        const entryPath = join(directory, entry.name)
        if (entry.isDirectory()) {
          // agent-lab 真题工作区刻意保留真实缺陷，不受产品门禁约束。
          if (entryPath.includes('devtools/agent-lab/tasks')) continue
          visit(entryPath)
          continue
        }
        if (!/\.tsx?$/u.test(entry.name)) continue
        if (entryPath === registryFile) continue
        if (/['"`]persist:/u.test(readFileSync(entryPath, 'utf8'))) {
          offenders.push(relative(sourceRoot, entryPath))
        }
      }
    }
    visit(sourceRoot)

    assert.deepEqual(offenders, [], `持久分区名必须登记在 browserWebviewPartition.ts：${offenders}`)
  })

  void test('falls back to denying permission requests before the browser runtime attaches', () => {
    for (const { permissionRequest } of installOnFakePartitions().values()) {
      assert.ok(permissionRequest)
      let granted: Nullable<boolean> = null
      ;(permissionRequest as (...args: unknown[]) => void)(
        null,
        'media',
        (allowed: boolean) => {
          granted = allowed
        },
        { requestingUrl: 'https://example.com/', securityOrigin: 'https://example.com' }
      )
      assert.equal(granted, false)
    }
  })
})

/** 使用实际 Electron handler 签名验证 session 的注册与回调生命周期。 */
function fakeSession() {
  let request: SessionPermissionRequestHandler | null = null
  let installations = 0
  const sink: PermissionSession = {
    setPermissionRequestHandler: (handler) => { request = handler; installations++ },
    setPermissionCheckHandler: () => undefined,
    setDevicePermissionHandler: () => undefined,
  }
  return {
    sink,
    get installations() { return installations },
    request: (callback: (allowed: boolean) => void) => {
      assert.ok(request)
      request(null!, 'media', callback, { requestingUrl: 'https://example.com', securityOrigin: 'https://example.com', isMainFrame: true })
    },
  }
}

void test('isolates browser handlers by session and does not reinstall native handlers', () => {
  const service = new SessionPermissionService({ admitRendererPermission: () => false })
  const first = fakeSession()
  const second = fakeSession()
  const renderer = fakeSession()
  service.installRendererSession(renderer.sink)
  service.installBrowserSession(first.sink)
  service.installBrowserSession(second.sink)
  service.installBrowserSession(first.sink)
  const release = service.registerBrowserHandler(first.sink, (_contents, _permission, callback) => callback(true))
  service.registerBrowserHandler(second.sink, (_contents, _permission, callback) => callback(false))
  const receipts: boolean[] = []
  first.request(value => receipts.push(value))
  second.request(value => receipts.push(value))
  renderer.request(value => receipts.push(value))
  assert.deepEqual(receipts, [true, false, false])
  assert.equal(first.installations, 1)
  assert.equal(second.installations, 1)
  release()
  first.request(value => receipts.push(value))
  assert.equal(receipts.at(-1), false)
})

void test('replacement denies pending requests and an old release cannot remove a new registration', () => {
  const service = new SessionPermissionService({ admitRendererPermission: () => false })
  const session = fakeSession()
  const pending: Array<(allowed: boolean) => void> = []
  const handler: SessionPermissionRequestHandler = (_contents, _permission, callback) => { pending.push(callback) }
  const first = service.registerBrowserHandler(session.sink, handler)
  const receipts: boolean[] = []
  session.request(value => receipts.push(value))
  const second = service.registerBrowserHandler(session.sink, handler)
  assert.deepEqual(receipts, [false])
  first()
  session.request(value => receipts.push(value))
  pending[0]!(true)
  assert.deepEqual(receipts, [false])
  second()
  assert.deepEqual(receipts, [false, false])
  pending[1]!(true)
  second()
  assert.deepEqual(receipts, [false, false])
})

void test('disposal settles all sessions once and leaves their native request handlers closed', () => {
  const service = new SessionPermissionService({ admitRendererPermission: () => true })
  const pending: Array<(allowed: boolean) => void> = []
  const sessions = [fakeSession(), fakeSession()]
  const receipts: boolean[] = []
  for (const session of sessions) {
    service.registerBrowserHandler(session.sink, (_contents, _permission, callback) => { pending.push(callback) })
    session.request(value => receipts.push(value))
  }
  service.dispose()
  service.dispose()
  assert.deepEqual(receipts, [false, false])
  for (const callback of pending) callback(true)
  sessions[0]!.request(value => receipts.push(value))
  assert.deepEqual(receipts, [false, false, false])
  assert.throws(() => service.installBrowserSession(fakeSession().sink), /closed/)
})

void test('request failures and repeated settlements cannot leave requests pending or grant twice', () => {
  const service = new SessionPermissionService({ admitRendererPermission: () => { throw new Error('policy failed') } })
  const session = fakeSession()
  service.installRendererSession(session.sink)
  const receipts: boolean[] = []
  session.request(value => receipts.push(value))
  service.registerBrowserHandler(session.sink, () => { throw new Error('browser failed') })
  session.request(value => receipts.push(value))
  service.registerBrowserHandler(session.sink, (_contents, _permission, callback) => {
    callback(true)
    callback(false)
    throw new Error('failed after response')
  })
  session.request(value => receipts.push(value))
  service.dispose()
  assert.deepEqual(receipts, [false, false, true])
})
