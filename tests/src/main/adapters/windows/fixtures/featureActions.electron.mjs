import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { appendFile, cp, mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as delay } from 'node:timers/promises'

import { createSkillRegistry } from '@velaros-ai/capabilities/skills'
import { createExclusiveSqliteLock } from '@velaros-ai/velaros/core/utils/ExclusiveSqliteLock'
import { app, BrowserWindow } from 'electron'

import { verifyFeaturePublicApi } from './featurePublicApi.electron.mjs'
import { FeatureActionIpc } from '@main/adapters/ipc/FeatureActionIpc'
import { createFeatureIpc } from '@main/adapters/ipc/FeatureIpc'
import { FeatureActionSandbox } from '@main/adapters/windows/FeatureActionSandbox'
import { FeatureActionService } from '@main/application/services/FeatureActionService'
import { FeatureService } from '@main/application/services/FeatureService'
import { FeatureActivationPreferences } from '@main/infrastructure/storage/FeatureActivationPreferences'
import { FeatureImport } from '@main/infrastructure/storage/FeatureImport'
import { PeopleStore } from '@main/infrastructure/storage/PeopleStore'
import { PluginStore } from '@main/infrastructure/storage/PluginStore'

const root = process.argv[2]
app.setPath('userData', join(root, 'electron'))
if (process.platform === 'darwin') app.setActivationPolicy('accessory')
app.on('window-all-closed', () => {})

async function verify() {
  await app.whenReady()
  const runtime = join(root, 'skills')
  await mkdir(runtime)
  const registry = createSkillRegistry({
    directory: runtime,
    builtins: [resolve('resources/skills/velaros-feature-development')],
    nodeVersion: process.versions.node,
    installer: { install: async () => {} },
    lock: createExclusiveSqliteLock(() => new DatabaseSync(join(runtime, 'lock.sqlite'))),
  })
  const distribution = {}
  const features = new FeatureService(
    registry,
    new FeatureImport(join(root, 'staging')),
    new PluginStore(join(root, 'archives'), resolve('resources/plugins')),
    distribution,
    new PeopleStore(join(root, 'people')),
    undefined,
    new FeatureActivationPreferences(join(root, 'preferences.json'), 'lite')
  )
  const actionIpc = new FeatureActionIpc(
    new FeatureActionService(features, new FeatureActionSandbox(), () => false)
  )
  const release = [createFeatureIpc(features).register(), actionIpc.register()]
  const window = new BrowserWindow({
    show: false,
    webPreferences: {
      preload: join(root, 'preload.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  })
  const evaluate = (code) => window.webContents.executeJavaScript(code)
  const until = async (expectation) => {
    const deadline = Date.now() + 6000
    while (!(await evaluate(expectation))) {
      if (Date.now() >= deadline)
        assert.fail(`${expectation}\n${await evaluate('document.body.innerText')}`)
      await delay(25)
    }
  }
  const install = (path) => features.install({ path, requestId: randomUUID() })
  const source = join(root, 'text-metrics')
  const manifestFile = join(source, 'feature.json')
  await cp(resolve('tests/fixtures/features/text-metrics'), source, { recursive: true })
  const manifest = JSON.parse(await readFile(manifestFile, 'utf8'))
  const [chat, selection] = manifest.contributes.actions
  const guarded = join(root, 'conditional')
  await mkdir(guarded)
  const optional = { id: 'text-metrics', version: '^2.0.0', optional: true }
  const guardedAction = {
    ...chat,
    label: 'Conditional',
    when: 'dependency.text-metrics.enabled',
    call: { module: 'feature:conditional', operation: 'count' },
  }
  const cross = { ...chat, id: 'via-provider', label: 'Cross count' }
  await writeFile(
    join(guarded, 'feature.json'),
    JSON.stringify({
      ...manifest,
      id: 'conditional',
      featureDependencies: [optional],
      runtime: { modules: [{ ...manifest.runtime.modules[0], module: 'feature:conditional' }] },
      contributes: { actions: [guardedAction, cross] },
    })
  )
  for (const file of ['provider.d.ts', 'provider.mjs'])
    await cp(join(source, file), join(guarded, file))
  try {
    await install(source)
    await install(guarded)
    const catalog = await features.catalog()
    const current = catalog.find((feature) => feature.id === manifest.id)
    const conditional = catalog.find((feature) => feature.id === 'conditional')
    const request = {
      id: current.id,
      generation: current.generation,
      actionId: chat.id,
      slot: chat.slot,
      text: 'one',
      sessionId: 'action-test',
    }
    const invoke = (changes) =>
      evaluate(`window.invokeAction(${JSON.stringify({ ...request, ...changes })})`)
    const deny = (result, code) => {
      assert.equal(result.ok, false, JSON.stringify(result))
      assert.equal(result.error.code, code, result.error.message)
    }
    await window.loadFile(join(root, 'index.html'))
    const button = (label) =>
      `Array.from(document.querySelectorAll('button')).find(b => b.textContent === ${JSON.stringify(label)})`
    await until(`!!${button(chat.label)}`)
    assert.equal(
      await evaluate(
        `!!${button(selection.label)} || !!${button('Conditional')} || !!${button(cross.label)}`
      ),
      false
    )
    await evaluate(`${button(chat.label)}.click()`)
    await until(`document.querySelector('output')?.textContent === '3'`)
    await evaluate(`window.selectParagraph('excerpt')`)
    await until(`!!${button(selection.label)}`)
    await evaluate(`${button(selection.label)}.click()`)
    await until(
      `Array.from(document.querySelectorAll('output')).some(el => el.textContent === '2')`
    )
    await evaluate(`window.selectParagraph('outside')`)
    await until(`!${button(selection.label)}`)
    deny(await invoke({ id: conditional.id, generation: conditional.generation }), 'UNAVAILABLE')
    deny(
      await invoke({ id: conditional.id, generation: conditional.generation, actionId: cross.id }),
      'UNAVAILABLE'
    )
    deny(await invoke({ slot: selection.slot }), 'UNAVAILABLE')
    deny(await invoke({ actionId: selection.id, slot: selection.slot, text: '' }), 'UNAVAILABLE')
    deny(await invoke({ module: 'feature:conditional' }), 'VALIDATION')
    deny(await invoke({ text: 'x'.repeat(65537) }), 'VALIDATION')

    // 真实升级激活 when；旧代次失效。再以同一模块声明慢操作、写操作与错误类型验证撤回和失败回执。
    const action = (id, operation) => ({ ...chat, id, call: { ...chat.call, operation } })
    const pending = action('pending', 'pending')
    manifest.version = '2.0.0'
    manifest.runtime.modules.push({
      module: 'feature:node-path',
      entry: 'requires-node.mjs',
      contract: 'requires-node.d.ts',
    })
    manifest.contributes.actions.push(
      pending,
      action('write', 'write'),
      action('bad', 'bad'),
      action('missing-export', 'missing'),
      action('browser-context', 'browserContext'),
      { id: 'finish', label: 'Finish', slot: 'chat', call: { ...chat.call, operation: 'finish' } },
      { ...chat, id: 'node', call: { module: 'feature:node-path', operation: 'count' } },
      { ...chat, id: 'bound', when: 'project.bound' }
    )
    await writeFile(manifestFile, JSON.stringify(manifest))
    await writeFile(
      join(source, 'requires-node.mjs'),
      "import { basename } from 'node:path'\nexport function count({ text }) { return basename(text).length }"
    )
    await writeFile(
      join(source, 'requires-node.d.ts'),
      '/** @OperationEffect none */\nexport function count(input: {text: string}): number'
    )
    await appendFile(
      join(source, 'provider.d.ts'),
      `
/** @OperationEffect none */
export function pending(input: {text:string}): Promise<number>
/** @OperationEffect write */
export function write(input: {text:string}): number
/** @OperationEffect none */
export function bad(input: {text:string}): number
/** @OperationEffect none */
export function missing(input: {text:string}): number
/** @OperationEffect none */
export function browserContext(input: {text:string}): boolean
/** @OperationEffect none */
export function finish(): void
`
    )
    await appendFile(
      join(source, 'provider.mjs'),
      `
export function finish() {}
export function pending() { return new Promise(() => {}) }
export function write() { return 1 }
export function bad() { return "wrong type" }
export function browserContext() {
  return self instanceof DedicatedWorkerGlobalScope && typeof process === 'undefined' &&
    typeof require === 'undefined' && typeof document === 'undefined' && !globalThis.electron
}
`
    )
    await install(source)
    const next = (await features.catalog()).find((feature) => feature.id === manifest.id)
    assert.notEqual(next.generation, current.generation)
    deny(await invoke({}), 'CONFLICT')
    await until(`!!${button('Conditional')}`)
    assert.deepEqual(
      (await invoke({ id: conditional.id, generation: conditional.generation })).data,
      { kind: 'inline', value: 1 }
    )
    assert.deepEqual(
      (
        await invoke({
          id: conditional.id,
          generation: conditional.generation,
          actionId: cross.id,
          text: 'a\nb',
        })
      ).data,
      { kind: 'inline', value: 2 }
    )
    assert.deepEqual(
      (await invoke({ generation: next.generation, actionId: 'browser-context' })).data,
      { kind: 'inline', value: true }
    )
    assert.deepEqual((await invoke({ generation: next.generation, actionId: 'finish' })).data, {
      kind: 'none',
    })
    for (const [actionId, code] of [
      ['write', 'UNAVAILABLE'],
      ['bad', 'VALIDATION'],
      ['missing-export', 'UNAVAILABLE'],
      ['node', 'UNAVAILABLE'],
      ['bound', 'UNAVAILABLE'],
    ])
      deny(await invoke({ actionId, generation: next.generation }), code)

    const loaded = Promise.withResolvers()
    app.once('web-contents-created', (_event, contents) => {
      contents.session.webRequest.onCompleted(
        { urls: ['https://*.invalid/operation.mjs'] },
        (details) => {
          if (details.statusCode === 200) loaded.resolve()
        }
      )
    })
    const running = invoke({ generation: next.generation, actionId: pending.id })
    await loaded.promise
    manifest.version = '2.0.1'
    await writeFile(manifestFile, JSON.stringify(manifest))
    await install(source)
    deny(await running, 'CONFLICT')
    deny(await invoke({ generation: next.generation }), 'CONFLICT')
    await features.setEnabled(current.id, false)
    deny(await invoke({ id: conditional.id, generation: conditional.generation }), 'UNAVAILABLE')
    await until(`!${button('Conditional')} && !${button(chat.label)}`)
    const guide = (await registry.list()).find((record) => record.manifest.name === '@velaros-ai/skill-feature-development')
    assert(guide?.builtin)
    await install(join(guide.directory, 'assets/line-counter'))
    const example = (await features.catalog()).find((entry) => entry.id === 'line-counter')
    assert.deepEqual((await invoke({ id: example.id, generation: example.generation,
      actionId: 'count-lines', slot: 'text-selection', text: 'one\r\n \r\ntwo' })).data, {
      kind: 'inline', value: 2,
    })
    await verifyFeaturePublicApi(root, features, distribution)
    assert.deepEqual(await readdir(join(runtime, 'leases')), [])
  } finally {
    window.destroy()
    for (const unregister of release.reverse()) unregister()
  }
}

void verify().then(
  () => {
    console.log('FEATURE_ACTIONS_PASS')
    app.exit(0)
  },
  (error) => {
    console.error(error)
    app.exit(1)
  }
)
