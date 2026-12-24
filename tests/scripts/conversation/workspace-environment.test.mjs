// 用途：通过真实 Node 与模型请求验证基础会话、默认上下文与按需能力。
import assert from 'node:assert/strict'
import { execFile, spawnSync } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { after, test as registerTest } from 'node:test'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'

import JSZip from 'jszip'
import { PDFDocument } from 'pdf-lib'
import { createMarkItDownLocator } from '@velaros-ai/capabilities/office/locator'
import { officialArchiveCatalog } from './fixtures/officialArchiveCatalog.mjs'
import { createSkillRegistry } from '@velaros-ai/capabilities/skills'
import { createExclusiveSqliteLock } from '@velaros-ai/velaros/core/utils/ExclusiveSqliteLock'
import { resolveNodeRuntimeBinding } from '@velaros-ai/velaros/node'
import { nodeRuntimePackages } from '@velaros-ai/velaros/script'

const root = resolve(import.meta.dirname, '../../..')
const node = process.env.VELAROS_OFFICE_TEST_NODE ?? process.execPath
const electronCase = process.versions.electron ? process.argv[3] : undefined
const test = (...args) => {
  if (!electronCase || args[0] === electronCase) registerTest(...args)
}
await mkdir(join(root, '.velaros/workspace'), { recursive: true })
const workspace = electronCase ? dirname(process.argv[1]) : join(root, '.velaros/workspace')
const directory = await mkdtemp(join(workspace, 'workspace-environment-test-'))
after(() => rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }))
const bundle = join(directory, 'entry.mjs')
const build = spawnSync(
  'bun',
  [
    'build',
    'tests/scripts/conversation/fixtures/workspaceEnvironmentEntry.ts',
    '--target=node',
    '--format=esm',
    '--packages=external',
    '--outfile',
    bundle,
  ],
  { cwd: root, encoding: 'utf8' }
)
assert.equal(build.status, 0, build.stderr)
const {
  WorkspaceSession,
  BuiltinFeatureAccess,
  ScheduledTaskService,
  createShellHostRegistry,
  FeatureService,
  FeatureImport,
  FeatureActivationPreferences,
  PluginStore,
} = await import(pathToFileURL(bundle).href)

async function open(
  t,
  project = false,
  launchWorker = false,
  install = ['browser'],
  wrapShell,
  taskScripts
) {
  const work = await mkdtemp(join(directory, 'case-'))
  const cwd = join(work, 'files')
  const store = join(work, 'skills')
  await mkdir(cwd)
  await mkdir(store)
  await mkdir(join(work, 'state'))
  const registry = createSkillRegistry({
    directory: store,
    nodeVersion: process.versions.node,
    builtins: ['project', 'scheduled-tasks'].map((name) => join(root, 'resources/skills', name)),
    packages: nodeRuntimePackages.defaults(),
    lock: createExclusiveSqliteLock(() => new DatabaseSync(join(store, 'lock.sqlite'))),
    installer: { install: async () => assert.fail('unexpected installation') },
  })
  const shells = createShellHostRegistry()
  if (wrapShell) {
    const host = shells.host.bind(shells)
    t.mock.method(shells, 'host', (...args) => wrapShell(host(...args)))
  }
  const featureDirectory = join(work, 'features')
  const catalogRoot = install.length
    ? await officialArchiveCatalog(root, join(work, 'media'), install)
    : join(root, 'resources/plugins')
  const archives = new PluginStore(join(work, 'plugins'), catalogRoot)
  const features = new FeatureService(
    registry,
    new FeatureImport(join(featureDirectory, 'staging')),
    archives,
    {
      getPluginManifest: async () => ({ baseUrl: '', value: { plugins: archives.seeds() } }),
      fetchPluginArtifact: async ({ file }) => archives.seedResponse(file),
    },
    { removeDefaultFeature: async () => assert.fail('unexpected uninstall') },
    undefined,
    new FeatureActivationPreferences(join(work, 'preferences.json'), 'lite')
  )
  await features.initialize()
  for (const id of install)
    await features.install({ requestId: `install-${id}`, distributionId: id })
  const access = new BuiltinFeatureAccess(features)
  const tasks = new ScheduledTaskService({
    path: join(work, 'tasks.json'),
    activation: () => access.signal('scheduled-tasks'),
    changed() {},
    run: async () => 'Trial succeeded',
    buildWorkflow: async (_task, trial) => ({
      sourceTrialRunId: trial.id,
      generatedAt: Date.now(),
      summary: 'Test workflow',
      steps: ['Summarize'],
      successCriteria: [],
      blockedConditions: [],
      outputContract: 'Text',
    }),
  })
  if (taskScripts) await features.setEnabled('scheduled-tasks', true)
  const frames = []
  const model = {
    id: 'workspace-environment-test',
    nativeTools: true,
    limits: { contextTokens: 128000, inputTokens: 110000, outputTokens: 12000 },
    estimate: async () => ({ tokens: 1000, precision: 'exact', basis: 'fixture' }),
    async *stream(request) {
      frames.push(request)
      const taskScript = taskScripts?.shift()
      if (taskScript)
        yield {
          type: 'tool-call',
          value: { id: `script-${frames.length}`, name: 'exec', input: { code: taskScript } },
        }
      else if (launchWorker === true && frames.length === 1)
        yield {
          type: 'tool-call',
          value: {
            id: 'worker',
            name: 'exec',
            input: {
              code: `import {start,wait} from 'velaros:agents';const job=await start({title:'确认工作区',task:'确认当前工作区',profile:'worker'});console.log(JSON.stringify(await wait({id:job.id})));`,
            },
          },
        }
      else
        yield {
          type: 'tool-call',
          value: { id: 'finish', name: 'done', input: { message: '已检查' } },
        }
      yield { type: 'finish', reason: 'stop' }
    },
  }
  const host = new WorkspaceSession({
    shells,
    scheduledTasks: tasks,
    nodeExecutable: node,
    features,
    locateMarkItDown: () => {
      const root = features.resourceRoot('markitdown')
      return root ? createMarkItDownLocator({ resourceRoots: [root] }).resolve() : null
    },
  })
  const workspaceOptions = {
    assertCurrent: () => {},
    binding: await resolveNodeRuntimeBinding({
      cwd,
      executable: node,
      binding: { executionIdentity: work, authorizationScope: work },
    }),
    sessionId: 'session',
    resourcesDir: join(work, 'resources'),
    projects: project ? [cwd] : [],
    scheduledTaskScope: {
      activation: () => access.signal('scheduled-tasks'),
      currentProjects: () => (project ? [cwd] : []),
    },
    handoff: null,
    shellRoot: cwd,
    browser: {
      port: () => assert.fail('catalog discovery must not operate the browser'),
      environment: () => ({}),
    },
    model,
    dataDir: join(work, 'state'),
    signal: new AbortController().signal,
    confirmationMode: 'never-ask',
    showWidget: () => {},
    showCommandOutput: () => {},
  }
  let handle = await host.open(workspaceOptions)
  const reopen = async () => {
    await handle.close()
    handle = await host.open(workspaceOptions)
    return handle
  }
  t.after(async () => {
    await handle.close()
    await tasks.close()
    access.close()
    await shells.dispose()
    await features.dispose()
  })
  await handle.session.context.append({ kind: 'user', body: '检查当前工作区环境' })
  return { handle, frames, features, cwd, tasks, reopen }
}

async function catalog(handle) {
  const result = await handle.session.execute({
    source: `import {readFile} from 'node:fs/promises';console.log(JSON.stringify(JSON.parse(await readFile(process.env.VELAROS_HOST_DIR+'/index.json','utf8')).capabilities.map(item=>item.module)));`,
  })
  assert.equal(result.result.failed, undefined, JSON.stringify(result))
  return JSON.parse(result.result.process.stdout)
}

test('基础会话挂载可用能力，不根据项目展示绑定追加工作方法', async (t) => {
  for (const project of [false, true]) {
    await t.test(project ? '绑定项目' : '基础会话', async (t) => {
      const { handle, frames } = await open(t, project)
      const modules = await catalog(handle)
      for (const id of [
        'velaros:features',
        'velaros:project',
        'velaros:browser',
        'velaros:sandbox',
      ])
        assert(modules.includes(id), id)
      assert(!modules.includes('velaros:office'))
      assert(!modules.includes('velaros:markitdown'))
      assert(!modules.includes('velaros:skills'))
      assert(!modules.includes('velaros:long-term-memory'))
      for await (const event of handle.session.submit('确认执行环境'))
        assert.notEqual(event.type, 'error', JSON.stringify(event))
      assert.match(frames[0].instructions, /Node.js ESM/)
      assert.doesNotMatch(
        JSON.stringify(frames[0]),
        /velaros:markitdown|desktop\.markitdown|toMarkdown/i
      )
      assert.match(JSON.stringify(frames[0]), /desktop\.sandbox\/rehearse/u)
      assert.doesNotMatch(
        frames[0].instructions,
        /import \{commit, inspect, undo\}|inspect\(\{maxTextChars:4000|rgPath|新增测试/
      )
    })
  }
})

test('仅安装 MarkItDown 后，真实转换器可读取文件', {
  skip: !process.env.VELAROS_TEST_OFFICIAL_ARCHIVES,
}, async (t) => {
  const { handle, cwd } = await open(t, false, false, ['markitdown'])
  const modules = await catalog(handle)
  assert(modules.includes('velaros:markitdown'))
  assert(!modules.includes('velaros:office'))
  await writeFile(join(cwd, 'only.txt'), 'standalone MarkItDown proof')
  const receipt = await handle.session.execute({
    source: `import {toMarkdown} from 'velaros:markitdown'; console.log(JSON.stringify(await toMarkdown({inputPath:'only.txt'})))`,
  })
  assert.equal(receipt.result.failed, undefined, JSON.stringify(receipt))
  assert.match(receipt.result.process.stdout, /standalone MarkItDown proof/)
})

test('官方 Office 代次从会话生成和预览真实文件并在换代后拒绝旧绑定', {
  timeout: 120_000,
}, async (t) => {
  if (!process.versions.electron) {
    const application = await mkdtemp(join(directory, 'office-electron-'))
    await mkdir(join(application, 'resources'))
    await mkdir(join(application, 'user-data'))
    await copyFile(
      join(root, 'resources/office-utility.cjs'),
      join(application, 'resources/office-utility.cjs')
    )
    const entry = join(application, 'main.mjs')
    await copyFile(join(import.meta.dirname, 'fixtures/office-workspace-main.mjs'), entry)
    const electron = createRequire(import.meta.url)('electron')
    const env = { ...process.env, VELAROS_OFFICE_TEST_NODE: process.execPath }
    delete env.ELECTRON_RUN_AS_NODE
    delete env.NODE_TEST_CONTEXT
    const options = process.platform === 'linux' ? ['--ozone-platform=headless'] : []
    const { stdout } = await promisify(execFile)(
      electron,
      [entry, import.meta.filename, t.name, ...options],
      { cwd: root, env, timeout: 110_000 }
    )
    assert.match(stdout, /OFFICE_WORKSPACE_VERIFIED/u)
    return
  }
  const converting = Promise.withResolvers()
  const { handle, features, cwd } = await open(t, false, false, ['office'], (shell) => ({
    ...shell,
    inspectEnvironment: async (commands) =>
      commands?.includes('soffice')
        ? { commands: [{ name: 'soffice', path: 'soffice', available: true }] }
        : shell.inspectEnvironment(commands),
    runCommand: async (label, options, observer, signal) => {
      if (options?.nativeCommand?.file !== 'soffice')
        return shell.runCommand(label, options, observer, signal)
      assert.equal(options.waitForClose, true)
      assert(options.nativeCommand.args.includes('--convert-to'))
      converting.resolve()
      return new Promise((_resolve, reject) =>
        signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      )
    },
  }))
  const modules = await catalog(handle)
  assert(modules.includes('velaros:office'))
  assert(!modules.includes('velaros:markitdown'))
  const pdf = await PDFDocument.create()
  pdf.addPage().drawText('Archive PDF text')
  await writeFile(join(cwd, 'input.pdf'), await pdf.save())
  const receipt = await handle.session.execute({
    source: `
    import { load } from 'velaros:features';
    if (!(await load({id:'@velaros-ai/skill-office'})).instructions) throw Error('Office instructions missing');
    import { createWord, createSpreadsheet, createPresentation, preview, readPdf, editPdf, wordToPdf, latexToPdf } from 'velaros:office';
    const word = await createWord({outputPath:'proof.docx', content:'# Official document'});
    await createSpreadsheet({outputPath:'proof.xlsx', content:'name,value\\na,7'});
    await createPresentation({outputPath:'proof.pptx', content:'# Official slides'});
    const view = await preview({inputPath:word.path});
    const pdf = await readPdf({inputPath:'input.pdf', pages:[1], render:true});
    console.log([view.kind, pdf.pages[0].text, typeof editPdf, typeof wordToPdf, typeof latexToPdf].join('|'));
  `,
  })
  assert.equal(receipt.result.failed, undefined, JSON.stringify(receipt))
  assert.match(
    receipt.result.process.stdout,
    /docx\|Archive PDF text\|function\|function\|function/
  )
  for (const [file, entry] of [
    ['proof.docx', 'word/document.xml'],
    ['proof.xlsx', 'xl/worksheets/sheet1.xml'],
    ['proof.pptx', 'ppt/slides/slide1.xml'],
  ]) {
    const zip = await JSZip.loadAsync(await readFile(join(cwd, file)))
    assert(zip.file(entry), entry)
  }
  await assert.rejects(
    features.install({ requestId: 'local-shadow', path: join(root, 'resources/skills/office') }),
    { code: 'PERMISSION' }
  )
  const pending = handle.session.execute({
    source: `import {wordToPdf} from 'velaros:office'; await wordToPdf({inputPath:'proof.docx',outputPath:'cancelled.pdf'})`,
  })
  await Promise.race([
    converting.promise,
    pending.then((receipt) => assert.fail(JSON.stringify(receipt))),
  ])
  await features.setEnabled('@velaros-ai/skill-office', false)
  assert((await pending).result.failed)
  await assert.rejects(readFile(join(cwd, 'cancelled.pdf')), { code: 'ENOENT' })
  const write = () =>
    handle.session.execute({
      source: `import {createWord} from 'velaros:office'; await createWord({outputPath:'revoked.docx',content:'denied'})`,
    })
  const missingOffice = (error) =>
    error.code === 'SCRIPT_CHECK' &&
    error.executed === false &&
    error.diagnostics?.some((item) => item.code === 2307 && item.message.includes('velaros:office'))
  await assert.rejects(write, missingOffice)
  await features.setEnabled('@velaros-ai/skill-office', true)
  await features.install({ requestId: 'replace', distributionId: 'office' })
  await assert.rejects(write, missingOffice)
  await assert.rejects(readFile(join(cwd, 'revoked.docx')), { code: 'ENOENT' })
})

test('基础会话可按需加载浏览器能力，无需切换工作区', async (t) => {
  const { handle, frames } = await open(t)
  assert.equal((await catalog(handle)).includes('velaros:browser'), true)
  const loaded = await handle.session.execute({
    source: `import {load} from 'velaros:features';console.log(Boolean((await load({id:'@velaros-ai/skill-browser'})).instructions));`,
  })
  assert.equal(loaded.result.failed, undefined, JSON.stringify(loaded))
  assert.equal(loaded.result.process.stdout.trim(), 'true')
  assert.equal((await catalog(handle)).includes('velaros:browser'), true)
  for await (const event of handle.session.submit('继续日常任务'))
    assert.notEqual(event.type, 'error', JSON.stringify(event))
  assert.doesNotMatch(frames[0].instructions, /commit\(|新增测试|rgPath/)
})

test('基础会话直接使用 Project 的 JS/TS 语义诊断', async (t) => {
  const { handle } = await open(t)
  const result = await handle.session.execute({
    source: `
      import { writeFile } from 'node:fs/promises'
      import { query } from 'velaros:code'
      await writeFile('sample.ts', 'export const count: number = "wrong"')
      export default await query({ intent: 'diagnostics', path: 'sample.ts' })
    `,
  })
  assert.equal(result.result.failed, undefined, JSON.stringify(result))
  assert.match(JSON.stringify(result.rawValue), /2322/u)
})

test('引用默认能力时需要能力服务', async (t) => {
  const shells = createShellHostRegistry()
  t.after(() => shells.dispose())
  const host = new WorkspaceSession({ shells, nodeExecutable: process.execPath })
  for (const selection of [
    {
      person: {
        id: '11111111-1111-4111-8111-111111111111',
        name: 'Fixture',
        templateId: 'engineering',
        templateVersion: 1,
        createdAt: 1,
        configuration: {
          capabilities: ['example-feature'],
          instructions: '',
          preferences: { language: 'auto', responseStyle: 'concise' },
        },
      },
    },
  ]) {
    await assert.rejects(
      host.open({
        ...selection,
        assertCurrent: () => {},
        shellRoot: directory,
        binding: { executionIdentity: 'missing-features', authorizationScope: 'missing-features' },
        sessionId: 'missing-features',
        dataDir: join(directory, 'missing-features'),
        signal: new AbortController().signal,
        confirmationMode: 'never-ask',
        model: {
          id: 'must-not-run',
          limits: { contextTokens: 128000, inputTokens: 110000, outputTokens: 12000 },
          async *stream() {
            yield assert.fail('missing Features must fail before model execution')
          },
        },
        showWidget() {},
        showCommandOutput() {},
      }),
      (error) => error.code === 'UNAVAILABLE'
    )
  }
})

test('匿名子任务具有独立基础上下文，不继承项目工作方法', async (t) => {
  const { handle, frames } = await open(t, true, true)
  for await (const event of handle.session.submit('核实子任务上下文'))
    assert.notEqual(event.type, 'error', JSON.stringify(event))
  assert(frames.length >= 3)
  assert.doesNotMatch(
    frames[1].instructions,
    /当前是项目工作区|import \{commit, inspect, undo\}|当前是浏览器工作区/
  )
})

test('真实 WorkspaceSession 加载定时任务包，免询问模式仍需要用户确认，停用立即阻断原句柄', {
  timeout: 60000,
}, async (t) => {
  const scripts = []
  const { handle, features, cwd, tasks, reopen } = await open(
    t,
    true,
    false,
    [],
    undefined,
    scripts
  )
  const id = 'scheduled-tasks'
  const module = 'velaros:scheduled-tasks'
  assert((await catalog(handle)).includes(module))
  const execute = (source) => handle.session.execute({ source })
  const read = await execute(
    `import {search,load} from 'velaros:features'; import {list} from 'velaros:scheduled-tasks'; console.log(JSON.stringify({hits:await search({query:'scheduled-tasks'}), guide:(await load({id:'scheduled-tasks'})).instructions, visible:await list()}))`
  )
  assert.equal(read.result.failed, undefined, JSON.stringify(read.result))
  const { hits, guide, visible } = JSON.parse(read.result.process.stdout)
  assert(JSON.stringify(hits).includes(id))
  assert.match(guide, /pause\(\{id\}\)/)
  assert.deepEqual(visible, [])
  const draft = {
    projectRoot: cwd,
    name: 'Weekly review',
    prompt: 'Summarize the release',
    schedule: { start: '2099-12-23T10:00', frequency: 'weekly' },
  }
  const run = async (script, approve) => {
    scripts.push(script)
    const prompts = []
    for await (const event of handle.session.submit('Manage the project schedule')) {
      assert.notEqual(event.type, 'error', JSON.stringify(event))
      if (event.type !== 'interaction') continue
      prompts.push(event.request.message)
      await handle.session.answer({
        id: event.request.id,
        runId: event.runId,
        value: { approved: approve },
      })
    }
    assert.equal(prompts.length, 1)
    return prompts[0]
  }
  const create = `import {createDraft} from 'velaros:scheduled-tasks'; console.log(await createDraft(${JSON.stringify(draft)}))`
  assert.match(await run(create, false), /Weekly review/)
  assert.deepEqual((await tasks.list()).tasks, [])
  assert.match(await run(create, true), /Summarize the release/)
  const [task] = (await tasks.list()).tasks
  assert.equal(task.name, draft.name)
  await tasks.command({ action: 'trial', id: task.id })
  for (
    let attempt = 0;
    attempt < 100 && (await tasks.list()).tasks[0].readiness !== 'ready';
    attempt++
  )
    await new Promise((resolve) => setTimeout(resolve, 5))
  await tasks.command({ action: 'enable', id: task.id })
  const pause = `import {pause} from 'velaros:scheduled-tasks'; console.log(await pause({id:'${task.id}'}))`
  await run(pause, false)
  assert.equal((await tasks.list()).tasks[0].enabled, true)
  const prompt = await run(pause, true)
  assert.equal((await tasks.list()).tasks[0].readiness, 'paused')
  assert(prompt.includes(task.id) && prompt.includes(cwd))
  await features.setEnabled(id, false)
  await assert.rejects(
    execute(`import {list} from 'velaros:scheduled-tasks'; console.log(await list())`),
    (error) =>
      error.code === 'SCRIPT_CHECK' &&
      error.executed === false &&
      error.diagnostics.some((item) => item.message.includes(module))
  )
  const next = await reopen()
  assert(!(await catalog(next)).includes(module))
  const gone = await next.session.execute({
    source: `import {search} from 'velaros:features';console.log(JSON.stringify(await search({query:'scheduled-tasks'})))`,
  })
  assert.equal(gone.result.failed, undefined, JSON.stringify(gone.result))
  assert(!gone.result.process.stdout.includes('"id":"scheduled-tasks"'))
})
