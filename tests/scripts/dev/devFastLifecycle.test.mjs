// 用途：真实开发入口在启动失败、重启失败和关闭交错时归还自己持有的资源。
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { acquireBuildLock } from '../../../scripts/build/buildIncremental.mjs'

const repositoryRoot = fileURLToPath(new URL('../../../', import.meta.url))
const launcher = resolve(repositoryRoot, 'scripts/dev/devFast.mjs')
const viteModule = import.meta.resolve('vite')
const packagesModule = pathToFileURL(
  resolve(repositoryRoot, 'scripts/build/linkedWorkspacePackages.mjs')
).href

async function fixture(t, mode) {
  const temporaryRoot = await realpath(tmpdir())
  const root = await mkdtemp(join(temporaryRoot, 'velaros-dev-lifecycle-'))
  const entry = join(root, 'electron.mjs')
  const preload = join(root, 'ports.mjs')
  const trace = join(root, 'trace.jsonl')
  // 清理在异步准备之前登记；尚未取得启动进程时由 null 明确表示未持有。
  let child = null
  const liveChildren = new Set()
  t.after(async () => {
    if (child?.exitCode === null && child.signalCode === null) {
      child.kill('SIGKILL')
      await once(child, 'exit')
    }
    for (const pid of liveChildren) {
      try {
        process.kill(pid, 'SIGKILL')
      } catch (error) {
        if (error.code !== 'ESRCH') throw error
      }
    }
    const actual = await realpath(root)
    assert.equal(dirname(actual), temporaryRoot)
    assert.ok(basename(actual).startsWith('velaros-dev-lifecycle-'))
    await rm(actual, { recursive: true, force: true })
  })
  const [bundled, external] = await Promise.all(
    ['mainBundledPlatformPackages.json', 'mainExternalEsmPlatformPackages.json'].map(async (file) =>
      JSON.parse(await readFile(join(repositoryRoot, 'scripts/build', file), 'utf8'))
    )
  )
  const names = new Set([...bundled, ...external])
  const externalName = external.find((name) => !bundled.includes(name))
  if (mode === 'external-watch' && !externalName) {
    t.skip('The current main package lists have no external-only package.')
    return null
  }
  const runtimeRoot = join(root, 'linked-runtime')
  const logicalRuntimeRoot = externalName ? join(root, 'node_modules', externalName) : null
  const rendererRoot = join(root, 'renderer-package')
  const rendererName = '@velaros-ai/renderer-fixture'
  if (mode === 'external-watch') names.add(rendererName)
  for (const source of ['src/main', 'src/preload', 'src/shared', 'packages/ipc/src'])
    await mkdir(join(root, source), { recursive: true })
  await writeFile(
    join(root, 'package.json'),
    JSON.stringify({
      type: 'module',
      dependencies: Object.fromEntries([...names].map((name) => [name, '0.0.0'])),
    })
  )
  for (const name of names) {
    const logicalRoot = join(root, 'node_modules', name)
    const directory =
      mode !== 'external-watch'
        ? logicalRoot
        : name === externalName
          ? runtimeRoot
          : name === rendererName
            ? rendererRoot
            : logicalRoot
    await mkdir(directory, { recursive: true })
    const exports =
      mode === 'external-watch' && name === externalName
        ? { '.': './dist/index.js', './runtime': './modules/runtime/template.js' }
        : {}
    await writeFile(join(directory, 'package.json'), JSON.stringify({ name, exports }))
    if (directory !== logicalRoot) {
      await mkdir(dirname(logicalRoot), { recursive: true })
      await symlink(directory, logicalRoot, process.platform === 'win32' ? 'junction' : 'dir')
      await mkdir(join(directory, 'dist'))
      await writeFile(join(directory, 'dist/index.js'), 'export const version = 1\n')
    }
  }
  if (mode === 'external-watch') {
    await mkdir(join(runtimeRoot, 'modules/runtime'), { recursive: true })
    await writeFile(join(runtimeRoot, 'modules/runtime/template.js'), 'export const template = 1\n')
  }
  await writeFile(
    entry,
    `
    let stopping = false
    const finish = () => process.exit(0)
    const stop = () => {
      stopping = true
      process.send({ stopping: true })
      if (process.env.DEV_LIFECYCLE_MODE !== 'close-during-restart') finish()
    }
    process.on('message', message => {
      if (message.stop) stop()
      if (message.release && stopping) finish()
    })
    setInterval(() => {}, 1000)
    process.send({ ready: true })
  `
  )
  await writeFile(
    preload,
    `
    import { registerHooks } from 'node:module'
    import { spawn } from 'node:child_process'
    import { appendFileSync } from 'node:fs'
    const root = ${JSON.stringify(root)}
    const entry = ${JSON.stringify(entry)}
    const mode = ${JSON.stringify(mode)}
    const record = event => {
      appendFileSync(${JSON.stringify(trace)}, JSON.stringify(event) + String.fromCharCode(10))
      process.send(event)
    }
    const children = new Set()
    globalThis.devLifecycle = { root, entry, mode, record, spawn, children, spawnCount: 0, active: 0,
      runtimeRoot: ${JSON.stringify(runtimeRoot)}, rendererRoot: ${JSON.stringify(rendererRoot)} }
    Object.defineProperty(process.stdin, 'isTTY', { value: true })
    process.on('message', message => {
      if (message.kind === 'restart') process.stdin.emit('data', 'r')
      if (message.kind === 'shutdown') {
        process.emit('SIGINT')
        record({ kind: 'shutdown.admitted' })
      }
      if (message.kind === 'release')
        for (const child of children) child.send({ release: true })
    })
    const sources = {
      'fixture:vite': ${JSON.stringify(`
        import { createLogger as createViteLogger, createServer as createViteServer } from ${JSON.stringify(viteModule)}
        import { resolve } from 'node:path'
        import { isPathInside } from ${JSON.stringify(packagesModule)}
        const f = globalThis.devLifecycle
        const logger = createViteLogger('silent')
        logger.info = message => f.record({ kind: 'info', message })
        logger.error = message => f.record({ kind: 'error', message })
        logger.warn = message => f.record({ kind: 'warn', message })
        export const createLogger = () => logger
        export async function createServer(config) {
          f.record({ kind: 'server.create' })
          if (f.mode === 'create-failure') throw new Error('fixture create failed')
          const server = await createViteServer({
            ...config, configFile: false, root: f.root, customLogger: logger,
            cacheDir: f.root + '/vite-cache', optimizeDeps: { noDiscovery: true },
            server: { ...config.server, host: '127.0.0.1', port: 0,
              watch: f.mode === 'external-watch' ? { ...config.server.watch, ignoreInitial: true } : null },
          })
          if (f.mode === 'external-watch') {
            server.watcher.on('all', (event, file) => {
              if (isPathInside(file, f.runtimeRoot) || isPathInside(file, f.rendererRoot))
                f.record({ kind: 'renderer.event', event, file: resolve(file) })
            })
            const ignored = server.config.server.watch.ignored
            f.record({ kind: 'renderer.ignored',
              dist: ignored(resolve(f.runtimeRoot, 'dist/index.js')),
              modules: ignored(resolve(f.runtimeRoot, 'modules/runtime/template.js')) })
          }
          const listen = server.listen.bind(server)
          server.listen = async () => {
            await listen()
            f.record({ kind: 'server.listen' })
            if (f.mode === 'listen-close-failure') throw new Error('fixture listen failed')
          }
          const close = server.close.bind(server)
          server.close = async () => {
            f.record({ kind: 'server.close' })
            await close()
            if (f.mode === 'listen-close-failure') throw new Error('fixture close failed')
          }
          server.printUrls = () => {}
          return server
        }
      `)},
      'fixture:electron-vite': ${JSON.stringify(`
        import { isLinkedPackageDistPath, listLinkedVelarosPackageRoots } from ${JSON.stringify(packagesModule)}
        export async function resolveConfig() {
          const f = globalThis.devLifecycle
          const linked = listLinkedVelarosPackageRoots(f.root)
          return { config: { renderer: { server: { watch: f.mode === 'external-watch'
            ? { ignored: path => isLinkedPackageDistPath(path, linked) } : null } } } }
        }
      `)},
      'fixture:esbuild': 'export async function build() { globalThis.devLifecycle.record({ kind: "build" }) }',
      'fixture:packages': ${JSON.stringify(`
        export { isPathInside, packageOutputDirectories } from ${JSON.stringify(packagesModule)}
        export function assertInstalledVelarosPackageVersions() {}
        export function installedVelarosPackageDistFingerprint() { return 'fixture' }
      `)},
      'fixture:fs': ${JSON.stringify(`
        import { existsSync as exists, realpathSync, watch as observe } from 'node:fs'
        import { resolve } from 'node:path'
        export { realpathSync }
        export function watch(root, options, listener) {
          const f = globalThis.devLifecycle
          const watcher = observe(root, options, (event, filename) => {
            if (f.mode === 'external-watch') f.record({ kind: 'main.watch.event', event,
              file: filename === null ? null : resolve(root, filename) })
            listener(event, filename)
          })
          if (f.mode === 'external-watch') {
            f.record({ kind: 'main.watch.root', path: resolve(root) })
            watcher.once('close', () => f.record({ kind: 'main.watch.close', path: resolve(root) }))
          }
          return watcher
        }
        export function existsSync(path) {
          const result = exists(path)
          const f = globalThis.devLifecycle
          if (f.mode === 'external-watch' && result && resolve(path) === resolve(f.root, '.velaros/workspace/desktop-build-incremental.lock'))
            f.record({ kind: 'build.locked' })
          return result
        }
      `)},
      'fixture:snapshot': ${JSON.stringify(`
        import { mkdir, rm, writeFile } from 'node:fs/promises'
        import { join } from 'node:path'
        export async function createRendererPackageSnapshot(root) {
          const directory = join(root, 'owned-snapshot')
          await mkdir(directory)
          await writeFile(join(directory, 'snapshot.txt'), 'owned')
          const f = globalThis.devLifecycle
          f.record({ kind: 'snapshot.created', directory })
          return { aliases: [], directory, async dispose() {
            f.record({ kind: 'snapshot.dispose' })
            await rm(directory, { recursive: true })
          } }
        }
      `)},
      'fixture:child-process': ${JSON.stringify(`
        export function spawn(file, args, options) {
          const f = globalThis.devLifecycle
          const count = ++f.spawnCount
          f.record({ kind: 'spawn.attempt', count })
          const failure = f.mode === 'spawn-failure' || (f.mode === 'restart-failure' && count === 2)
          const child = f.spawn(failure ? f.root + '/missing-executable' : process.execPath,
            [f.entry], { ...options, stdio: ['inherit', 'inherit', 'inherit', 'ipc'] })
          const kill = child.kill.bind(child)
          // Windows 的 SIGTERM 会直接终止 Node；此端口用 IPC 交付真实退出请求。
          child.kill = signal => signal === 'SIGTERM' ? child.send({ stop: true }) : kill(signal)
          f.children.add(child)
          child.once('spawn', () => {
            f.record({ kind: 'child.spawn', pid: child.pid, active: ++f.active })
          })
          child.once('error', error => f.record({ kind: 'child.error', code: error.code }))
          child.on('message', message => f.record({
            kind: message.ready ? 'child.ready' : 'child.stopping', pid: child.pid,
          }))
          child.once('close', () => {
            f.children.delete(child)
            if (child.pid) f.active--
            f.record({ kind: 'child.close', pid: child.pid })
          })
          return child
        }
      `)},
    }
    const dependencies = new Map([
      ['vite', 'fixture:vite'], ['electron-vite', 'fixture:electron-vite'],
      ['esbuild', 'fixture:esbuild'], ['../build/linkedWorkspacePackages.mjs', 'fixture:packages'],
      ['node:fs', 'fixture:fs'],
      ['./rendererPackageSnapshot.mjs', 'fixture:snapshot'], ['node:child_process', 'fixture:child-process'],
    ])
    registerHooks({
      resolve(specifier, context, nextResolve) {
        if (context.parentURL === ${JSON.stringify(pathToFileURL(launcher).href)} && dependencies.has(specifier))
          return { url: dependencies.get(specifier), shortCircuit: true }
        return nextResolve(specifier, context)
      },
      load(url, context, nextLoad) {
        if (Object.hasOwn(sources, url))
          return { format: 'module', source: sources[url], shortCircuit: true }
        return nextLoad(url, context)
      },
    })
  `
  )
  const messages = []
  const waiting = new Set()
  let stderr = ''
  child = spawn(process.execPath, ['--import', pathToFileURL(preload).href, launcher], {
    cwd: root,
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe', 'ipc'],
    env: {
      ...process.env,
      ELECTRON_ENTRY: entry,
      DEV_LIFECYCLE_MODE: mode,
      VELAROS_DEV_AUTO_RESTART_MAIN: '0',
    },
  })
  child.stderr.on('data', (bytes) => {
    stderr += bytes
  })
  child.stdout.resume()
  child.on('message', (message) => {
    messages.push(message)
    if (message.kind === 'child.spawn') liveChildren.add(message.pid)
    if (message.kind === 'child.close') liveChildren.delete(message.pid)
    for (const check of waiting) check()
  })
  const exited = once(child, 'exit')
  const waitFor = (predicate) =>
    new Promise((resolveReady, reject) => {
      const check = () => {
        if (predicate(messages)) {
          clearTimeout(timeout)
          waiting.delete(check)
          resolveReady()
        }
      }
      const timeout = setTimeout(() => {
        waiting.delete(check)
        reject(
          new Error(
            `Dev lifecycle fixture did not reach its expected state: ${stderr}\n${JSON.stringify(messages)}`
          )
        )
      }, 5000)
      waiting.add(check)
      check()
    })
  return {
    root,
    runtimeRoot,
    logicalRuntimeRoot,
    rendererRoot,
    messages,
    waitFor,
    send: (kind) => child.send({ kind }),
    async finish() {
      const [code] = await exited
      return {
        code,
        stderr,
        events: (await readFile(trace, 'utf8'))
          .trim()
          .split('\n')
          .map((line) => JSON.parse(line)),
      }
    },
  }
}

for (const mode of ['create-failure', 'listen-close-failure', 'spawn-failure']) {
  test(`dev startup releases owned resources after ${mode}`, { timeout: 10000 }, async (t) => {
    const f = await fixture(t, mode)
    const result = await f.finish()
    assert.equal(result.code, 1, result.stderr)
    await assert.rejects(readFile(join(f.root, 'owned-snapshot/snapshot.txt')), { code: 'ENOENT' })
    assert.equal(result.events.filter((event) => event.kind === 'snapshot.dispose').length, 1)
    if (mode !== 'create-failure')
      assert.equal(result.events.filter((event) => event.kind === 'server.close').length, 1)
    if (mode === 'listen-close-failure') {
      const diagnostic = result.events
        .filter((event) => event.kind === 'error')
        .map((event) => event.message)
        .join('\n')
      assert.match(diagnostic, /fixture listen failed/)
      assert.match(diagnostic, /fixture close failed/)
    }
    if (mode === 'spawn-failure')
      assert.ok(
        result.events.some((event) => event.kind === 'child.error' && event.code === 'ENOENT')
      )
    assert.doesNotMatch(result.stderr, /Unhandled 'error' event/)
  })
}

test(
  'a failed restart is reported and a later explicit restart still executes serially',
  { timeout: 10000 },
  async (t) => {
    const f = await fixture(t, 'restart-failure')
    await f.waitFor(
      (events) =>
        events.some((event) => event.kind === 'child.ready') &&
        events.some((event) => event.kind === 'info' && event.message.includes('type "r"'))
    )
    f.send('restart')
    await f.waitFor((events) =>
      events.some((event) => event.kind === 'error' && event.message.includes('ENOENT'))
    )
    f.send('restart')
    await f.waitFor((events) => events.filter((event) => event.kind === 'child.ready').length === 2)
    f.send('shutdown')
    const result = await f.finish()
    assert.equal(result.code, 0, result.stderr)
    assert.equal(result.events.filter((event) => event.kind === 'spawn.attempt').length, 3)
    assert.ok(
      result.events
        .filter((event) => event.kind === 'child.spawn')
        .every((event) => event.active === 1)
    )
    await assert.rejects(
      readFile(join(f.root, 'owned-snapshot/snapshot.txt')),
      { code: 'ENOENT' },
      JSON.stringify(result.events)
    )
  }
)

test(
  'closing during a restart fences queued starts and waits for the owned child to exit',
  { timeout: 10000 },
  async (t) => {
    const f = await fixture(t, 'close-during-restart')
    await f.waitFor(
      (events) =>
        events.some((event) => event.kind === 'child.ready') &&
        events.some((event) => event.kind === 'info' && event.message.includes('type "r"'))
    )
    f.send('restart')
    await f.waitFor((events) => events.some((event) => event.kind === 'child.stopping'))
    f.send('restart')
    f.send('shutdown')
    await f.waitFor((events) => events.some((event) => event.kind === 'shutdown.admitted'))
    assert.equal(
      f.messages.some((event) => event.kind === 'snapshot.dispose'),
      false
    )
    f.send('release')
    const result = await f.finish()
    assert.equal(result.code, 0, result.stderr)
    assert.equal(result.events.filter((event) => event.kind === 'spawn.attempt').length, 1)
    const closed = result.events.findIndex((event) => event.kind === 'child.close')
    const serverClosed = result.events.findIndex((event) => event.kind === 'server.close')
    const snapshotDisposed = result.events.findIndex((event) => event.kind === 'snapshot.dispose')
    assert.ok(closed >= 0 && serverClosed > closed && snapshotDisposed > serverClosed)
  }
)

test(
  'external-only outputs survive clean and respect the build lock without auto restarting',
  { timeout: 10000 },
  async (t) => {
    const f = await fixture(t, 'external-watch')
    if (!f) return
    await f.waitFor(
      (events) =>
        events.some((event) => event.kind === 'child.ready') &&
        events.some((event) => event.kind === 'main.watch.root' && event.path === f.runtimeRoot)
    )
    const roots = f.messages
      .filter((event) => event.kind === 'main.watch.root')
      .map((event) => event.path)
    assert.ok(roots.includes(f.runtimeRoot))
    assert.equal(new Set(roots).size, roots.length)
    assert.equal(roots.includes(f.rendererRoot), false)
    assert.ok(
      f.messages.some((event) => event.kind === 'renderer.ignored' && event.dist && event.modules)
    )
    const initialBuilds = f.messages.filter((event) => event.kind === 'build').length
    const lockPath = join(f.root, '.velaros/workspace/desktop-build-incremental.lock')
    const modules = join(f.runtimeRoot, 'modules')
    const template = join(modules, 'runtime/template.js')
    const distEntry = join(f.runtimeRoot, 'dist/index.js')
    const rendererEntry = join(f.rendererRoot, 'dist/index.js')
    const releaseDist = acquireBuildLock(lockPath)
    try {
      await writeFile(rendererEntry, 'export const version = 2\n')
      await writeFile(distEntry, 'export const version = 2\n')
      await f.waitFor((events) => events.some((event) => event.kind === 'build.locked'))
      assert.ok(
        f.messages.some((event) => event.kind === 'main.watch.event' && event.file === distEntry)
      )
      assert.equal(f.messages.filter((event) => event.kind === 'build').length, initialBuilds)
    } finally {
      releaseDist()
    }
    await f.waitFor((events) =>
      events.some((event) => event.kind === 'info' && event.message.includes('restart pending'))
    )
    assert.equal(f.messages.filter((event) => event.kind === 'build').length, initialBuilds + 2)
    assert.equal(f.messages.filter((event) => event.kind === 'spawn.attempt').length, 1)

    const releaseModules = acquireBuildLock(lockPath)
    const moduleEventsStart = f.messages.length
    const lockedBefore = f.messages.filter((event) => event.kind === 'build.locked').length
    const isModuleEvent = (event) =>
      event.kind === 'main.watch.event' &&
      (event.file === modules || event.file === join(modules, 'runtime') || event.file === template)
    try {
      assert.equal(dirname(modules), f.runtimeRoot)
      assert.equal(dirname(f.runtimeRoot), f.root)
      await rm(modules, { recursive: true })
      await f.waitFor((events) =>
        events
          .slice(moduleEventsStart)
          .some((event) => isModuleEvent(event) && event.event === 'rename')
      )
      const recreationStart = f.messages.length
      await mkdir(join(modules, 'runtime'), { recursive: true })
      await writeFile(template, 'export const template = 2\n')
      await f.waitFor(
        (events) =>
          events.filter((event) => event.kind === 'build.locked').length > lockedBefore &&
          events.slice(recreationStart).some(isModuleEvent)
      )
      assert.equal(await readFile(template, 'utf8'), 'export const template = 2\n')
      assert.equal(f.messages.filter((event) => event.kind === 'build').length, initialBuilds + 2)
      assert.equal(f.messages.filter((event) => event.kind === 'spawn.attempt').length, 1)
    } finally {
      releaseModules()
    }
    await f.waitFor(
      (events) =>
        events.filter((event) => event.kind === 'info' && event.message.includes('restart pending'))
          .length === 2
    )
    assert.equal(f.messages.filter((event) => event.kind === 'build').length, initialBuilds + 4)
    assert.equal(f.messages.filter((event) => event.kind === 'spawn.attempt').length, 1)
    f.send('shutdown')
    const result = await f.finish()
    assert.equal(result.code, 0, result.stderr)
    assert.equal(result.events.filter((event) => event.kind === 'child.spawn').length, 1)
    assert.equal(result.events.filter((event) => event.kind === 'snapshot.dispose').length, 1)
    assert.equal(
      result.events.filter((event) => event.kind === 'main.watch.close').length,
      roots.length
    )
    assert.equal(
      result.events.some(
        (event) =>
          event.kind === 'renderer.event' &&
          [distEntry, template, rendererEntry].includes(event.file)
      ),
      false
    )
  }
)
