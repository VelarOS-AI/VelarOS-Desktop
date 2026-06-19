/**
 * @test-meta
 * title: 外部 CDP 浏览器启动器
 * summary: 主进程 · 基础设施浏览器基础设施：Chrome DevToolsActivePort 发现和 page target 连接。
 * area: main
 */
import '../../../../shared/extensions'

import assert from 'node:assert/strict'
import { PassThrough } from 'node:stream'

import { test } from 'bun:test'

import type { BrowserPageDriver, BrowserPageDriverState } from '@velaros/browser-runtime'
import {
  type CdpBrowserPageDriverConnectOptions,
  CdpExternalBrowserLauncher,
} from '@velaros/browser-runtime'

class FakeExternalDriver implements BrowserPageDriver {
  readonly kind = 'external'
  disposed = false

  constructor(
    private readonly url: string,
    private readonly title: string,
    private readonly onDispose?: LooseOptional<() => void>
  ) {}

  public executeJavaScript<T = unknown>(): Promise<T> {
    return Promise.resolve(true as T)
  }

  public navigateTo(url: string): Promise<BrowserPageDriverState> {
    return Promise.resolve({ url, title: this.title })
  }

  public refreshPageState(): Promise<BrowserPageDriverState> {
    return Promise.resolve({ url: this.url, title: this.title })
  }

  public bringToFront(): Promise<void> {
    return Promise.resolve()
  }

  public getURL(): string {
    return this.url
  }

  public getTitle(): string {
    return this.title
  }

  public isDestroyed(): boolean {
    return this.disposed
  }

  public dispose(): void {
    this.disposed = true
    this.onDispose?.()
  }
}

function buildJsonResponse(body: unknown): Response {
  return {
    ok: true,
    text: async () => JSON.stringify(body),
  } as Response
}

function buildStderrStream(content: string): PassThrough {
  const stream = new PassThrough()
  stream.end(content)
  return stream
}

test('CdpExternalBrowserLauncher launches Chrome and connects the page target from json list', async () => {
  const spawned: Array<{ command: string; args: string[] }> = []
  const connected: Array<{ url: string; options: CdpBrowserPageDriverConnectOptions }> = []
  let removedActivePortPath: string | null = null
  const fakeChild = {
    exitCode: null as Nullable<number>,
    killed: false,
    kill: (): boolean => {
      fakeChild.killed = true
      return true
    },
  }
  const launcher = new CdpExternalBrowserLauncher({
    spawn: (command, args) => {
      spawned.push({ command, args })
      return fakeChild
    },
    unlink: async (path) => {
      removedActivePortPath = path
    },
    readFile: async () => '33333\n/devtools/browser/browser-id\n',
    fetch: async (url) => {
      assert.equal(String(url), 'http://127.0.0.1:33333/json/list')
      return buildJsonResponse([
        {
          type: 'browser',
          webSocketDebuggerUrl: 'ws://127.0.0.1:33333/devtools/browser/browser-id',
        },
        {
          type: 'page',
          url: 'https://example.com/',
          title: 'Example',
          webSocketDebuggerUrl: 'ws://127.0.0.1:33333/devtools/page/page-id',
        },
      ])
    },
    connectPageDriver: async (url, options) => {
      connected.push({ url, options })
      return new FakeExternalDriver(
        options.initialUrl || '',
        options.initialTitle || '',
        options.onDispose
      )
    },
    sleep: async () => undefined,
  })

  const session = await launcher.launch({
    executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    userDataDir: '/tmp/velaros-profile',
    url: 'https://example.com/',
  })

  assert.equal(spawned[0]?.command, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome')
  assert.equal(spawned[0]?.args.includes('--remote-debugging-port=0'), true)
  assert.equal(spawned[0]?.args.includes('--user-data-dir=/tmp/velaros-profile'), true)
  assert.equal(spawned[0]?.args.at(-1), 'https://example.com/')
  assert.equal(removedActivePortPath, '/tmp/velaros-profile/DevToolsActivePort')
  assert.equal(connected[0]?.url, 'ws://127.0.0.1:33333/devtools/page/page-id')
  assert.equal(session.driver.getURL(), 'https://example.com/')
  assert.equal(session.driver.getTitle(), 'Example')
  assert.equal(session.port, 33333)
})

test('CdpExternalBrowserLauncher launches explicit Chrome profiles with the real keychain', async () => {
  const spawned: Array<{ command: string; args: string[] }> = []
  const fakeChild = {
    exitCode: null as Nullable<number>,
    killed: false,
    kill: (): boolean => {
      fakeChild.killed = true
      return true
    },
  }
  const launcher = new CdpExternalBrowserLauncher({
    spawn: (command, args) => {
      spawned.push({ command, args })
      return fakeChild
    },
    unlink: async () => undefined,
    readFile: async () => '33333\n/devtools/browser/browser-id\n',
    fetch: async () =>
      buildJsonResponse([
        {
          type: 'page',
          url: 'https://example.com/',
          title: 'Example',
          webSocketDebuggerUrl: 'ws://127.0.0.1:33333/devtools/page/page-id',
        },
      ]),
    connectPageDriver: async (_url, options) =>
      new FakeExternalDriver(
        options.initialUrl || '',
        options.initialTitle || '',
        options.onDispose
      ),
    sleep: async () => undefined,
  })

  await launcher.launch({
    executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    userDataDir: '/Users/me/Library/Application Support/Google/Chrome',
    profileDirectory: 'Profile 1',
    url: 'https://example.com/',
  })

  assert.equal(spawned[0]?.args.includes('--profile-directory=Profile 1'), true)
  assert.equal(spawned[0]?.args.includes('--password-store=basic'), false)
  assert.equal(spawned[0]?.args.includes('--use-mock-keychain'), false)
  assert.equal(spawned[0]?.args.at(-1), 'https://example.com/')
})

test('CdpExternalBrowserLauncher keeps browser host alive when page driver is disposed', async () => {
  const removedDirs: string[] = []
  const fakeChild = {
    exitCode: null as Nullable<number>,
    killed: false,
    kill: (): boolean => {
      fakeChild.killed = true
      return true
    },
  }
  const launcher = new CdpExternalBrowserLauncher({
    existsSync: () => true,
    mkdtemp: async () => '/tmp/velaros-cdp-browser-generated',
    rm: async (path) => {
      removedDirs.push(path)
    },
    unlink: async () => undefined,
    spawn: () => fakeChild,
    readFile: async () => '44444\n/devtools/browser/browser-id\n',
    fetch: async () =>
      buildJsonResponse([
        {
          type: 'page',
          url: 'https://example.com/',
          title: 'Example',
          webSocketDebuggerUrl: 'ws://127.0.0.1:44444/devtools/page/page-id',
        },
      ]),
    connectPageDriver: async (_url, options) =>
      new FakeExternalDriver(
        options.initialUrl || '',
        options.initialTitle || '',
        options.onDispose
      ),
    sleep: async () => undefined,
  })

  const session = await launcher.launch({
    url: 'https://example.com/',
    platform: 'darwin',
  })

  session.driver.dispose?.()

  assert.equal(fakeChild.killed, false)
  assert.deepEqual(removedDirs, [])

  session.dispose()

  assert.equal(fakeChild.killed, true)
  assert.deepEqual(removedDirs, ['/tmp/velaros-cdp-browser-generated'])
})

test('CdpExternalBrowserLauncher disposes launched Unix process group', async () => {
  const killedPids: Array<{ pid: number; signal?: NodeJS.Signals | number }> = []
  const fakeChild = {
    pid: 12345,
    exitCode: null as Nullable<number>,
    killed: false,
    kill: (): boolean => {
      fakeChild.killed = true
      return true
    },
  }
  const launcher = new CdpExternalBrowserLauncher({
    existsSync: () => true,
    mkdtemp: async () => '/tmp/velaros-cdp-browser-process-group',
    rm: async () => undefined,
    unlink: async () => undefined,
    spawn: () => fakeChild,
    readFile: async () => '55555\n/devtools/browser/browser-id\n',
    fetch: async () =>
      buildJsonResponse([
        {
          type: 'page',
          url: 'https://example.com/',
          title: 'Example',
          webSocketDebuggerUrl: 'ws://127.0.0.1:55555/devtools/page/page-id',
        },
      ]),
    connectPageDriver: async (_url, options) =>
      new FakeExternalDriver(
        options.initialUrl || '',
        options.initialTitle || '',
        options.onDispose
      ),
    processKill: (pid, signal) => {
      killedPids.push({ pid, signal })
      return true
    },
    sleep: async () => undefined,
  })

  const session = await launcher.launch({
    url: 'https://example.com/',
    platform: 'darwin',
  })

  session.dispose()

  assert.deepEqual(killedPids, [{ pid: -12345, signal: 'SIGTERM' }])
  assert.equal(fakeChild.killed, false)
})

test('CdpExternalBrowserLauncher retries when Chrome exits before DevToolsActivePort', async () => {
  const removedDirs: string[] = []
  const spawnedProfiles: string[] = []
  const firstChild = {
    exitCode: 1 as Nullable<number>,
    killed: false,
    kill: (): boolean => {
      firstChild.killed = true
      return true
    },
  }
  const secondChild = {
    exitCode: null as Nullable<number>,
    killed: false,
    kill: (): boolean => {
      secondChild.killed = true
      return true
    },
  }
  const children = [firstChild, secondChild]
  let profileIndex = 0
  const launcher = new CdpExternalBrowserLauncher({
    existsSync: () => true,
    mkdtemp: async () => {
      const profile = `/tmp/velaros-cdp-browser-retry-${profileIndex}`
      profileIndex += 1
      return profile
    },
    rm: async (path) => {
      removedDirs.push(path)
    },
    unlink: async () => undefined,
    spawn: (_command, args) => {
      const userDataArg = args.find((arg) => arg.startsWith('--user-data-dir=')) ?? ''
      spawnedProfiles.push(userDataArg.replace('--user-data-dir=', ''))
      const child = children.shift()
      assert.ok(child)
      return child
    },
    readFile: async (path) => {
      assert.equal(path, '/tmp/velaros-cdp-browser-retry-1/DevToolsActivePort')
      return '66666\n/devtools/browser/browser-id\n'
    },
    fetch: async () =>
      buildJsonResponse([
        {
          type: 'page',
          url: 'https://example.com/',
          title: 'Example',
          webSocketDebuggerUrl: 'ws://127.0.0.1:66666/devtools/page/page-id',
        },
      ]),
    connectPageDriver: async (_url, options) =>
      new FakeExternalDriver(
        options.initialUrl || '',
        options.initialTitle || '',
        options.onDispose
      ),
    sleep: async () => undefined,
  })

  const session = await launcher.launch({
    url: 'https://example.com/',
    platform: 'darwin',
  })

  assert.deepEqual(spawnedProfiles, [
    '/tmp/velaros-cdp-browser-retry-0',
    '/tmp/velaros-cdp-browser-retry-1',
  ])
  assert.equal(firstChild.killed, true)
  assert.deepEqual(removedDirs, ['/tmp/velaros-cdp-browser-retry-0'])
  assert.equal(session.userDataDir, '/tmp/velaros-cdp-browser-retry-1')
})

test('CdpExternalBrowserLauncher adds Linux CI Chrome stability flags', async () => {
  const spawnedArgs: string[][] = []
  const fakeChild = {
    exitCode: null as Nullable<number>,
    killed: false,
    kill: (): boolean => {
      fakeChild.killed = true
      return true
    },
  }
  const launcher = new CdpExternalBrowserLauncher({
    existsSync: () => false,
    mkdtemp: async () => '/tmp/velaros-cdp-browser-linux-ci',
    rm: async () => undefined,
    unlink: async () => undefined,
    spawn: (_command, args) => {
      spawnedArgs.push(args)
      return fakeChild
    },
    readFile: async () => '77777\n/devtools/browser/browser-id\n',
    fetch: async () =>
      buildJsonResponse([
        {
          type: 'page',
          url: 'https://example.com/',
          title: 'Example',
          webSocketDebuggerUrl: 'ws://127.0.0.1:77777/devtools/page/page-id',
        },
      ]),
    connectPageDriver: async (_url, options) =>
      new FakeExternalDriver(
        options.initialUrl || '',
        options.initialTitle || '',
        options.onDispose
      ),
    sleep: async () => undefined,
  })

  await launcher.launch({
    env: { CI: '1' },
    platform: 'linux',
    url: 'https://example.com/',
  })

  assert.equal(spawnedArgs[0]?.includes('--no-sandbox'), true)
  assert.equal(spawnedArgs[0]?.includes('--disable-dev-shm-usage'), true)
})

test('CdpExternalBrowserLauncher includes Chrome stderr diagnostics on early exit', async () => {
  const children = Array.from({ length: 3 }, () => ({
    exitCode: 1 as Nullable<number>,
    killed: false,
    stderr: buildStderrStream('Failed to move to new namespace: sandbox error\n'),
    kill(): boolean {
      this.killed = true
      return true
    },
  }))
  const launcher = new CdpExternalBrowserLauncher({
    existsSync: () => true,
    mkdtemp: async () => '/tmp/velaros-cdp-browser-stderr',
    rm: async () => undefined,
    unlink: async () => undefined,
    spawn: () => {
      const child = children.shift()
      assert.ok(child)
      return child
    },
    readFile: async () => {
      throw new Error('DevToolsActivePort should not be read after early exit')
    },
    fetch: async () => {
      throw new Error('target list should not be fetched after early exit')
    },
    sleep: async () => undefined,
  })

  await assert.rejects(
    launcher.launch({
      platform: 'darwin',
      url: 'https://example.com/',
    }),
    /sandbox error[\s\S]*--no-sandbox/
  )
})
