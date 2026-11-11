import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { after, test } from 'node:test'
import { pathToFileURL } from 'node:url'

import { resolveNodeRuntimeBinding } from '@velaros-ai/velaros/node'

const root = resolve(import.meta.dirname, '../../..')
await mkdir(join(root, '.velaros/workspace'), { recursive: true })
const build = await mkdtemp(join(root, '.velaros/workspace/worker-budget-test-'))
after(() => rm(build, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }))
async function bundle(source, name) {
  const output = join(build, name)
  const result = spawnSync(
    'bun',
    ['build', source, '--target=node', '--format=esm', '--packages=external', '--outfile', output],
    { cwd: root, encoding: 'utf8', timeout: 30000, stdio: ['ignore', 'pipe', 'pipe'] }
  )
  assert.equal(result.status, 0, result.stderr)
  return import(pathToFileURL(output).href)
}
const { WorkspaceSession } = await bundle(
  'src/main/application/runtime/WorkspaceSession.ts',
  'workspace.mjs'
)
const { createShellHostRegistry } = await bundle(
  'src/main/application/services/ShellHostRegistry.ts',
  'shells.mjs'
)
const { ConversationFixturePerson } = await bundle(
  'tests/fixtures/conversationPerson.ts',
  'person.mjs'
)
const marker = (frame) => {
  const value = [...frame.protocol.matchAll(/当前帧标记：(@@\w+)。/g)].at(-1)
  assert(value, 'actual runtime frame marker')
  return value[1]
}

for (const mode of ['complete', 'cancel', 'deadline']) {
  test(
    `Desktop worker four-hour profile preserves parent ${mode}`,
    { timeout: 20000 },
    async (t) => {
      const directory = await mkdtemp(join(build, `${mode}-`))
      await mkdir(join(directory, 'state'))
      const binding = await resolveNodeRuntimeBinding({
        cwd: directory,
        executable: process.execPath,
        binding: {
          executionIdentity: `worker-budget:${mode}`,
          authorizationScope: 'fixture-authorized-person',
        },
      })
      const shells = createShellHostRegistry()
      const controller = new AbortController()
      const childEntered = Promise.withResolvers()
      let calls = 0
      let childSignal
      let childTiming
      const model = {
        id: 'worker-budget-fixture',
        limits: { contextTokens: 128000, inputTokens: 110000, outputTokens: 12000 },
        estimate: async () => ({ tokens: 1000, precision: 'exact', basis: 'test' }),
        async *stream(frame, signal) {
          calls++
          if (calls === 1) {
            const code =
              "import {profiles,start,wait} from 'velaros:agents'; import {writeFile} from 'node:fs/promises'; await writeFile('profiles.json',JSON.stringify(await profiles())); const job=await start({task:'Check worker budget'}); await wait({id:job.id});"
            yield { type: 'text', text: `${marker(frame)} execute\n${code}\n${marker(frame)}` }
          } else if (calls === 2) {
            childSignal = signal
            const view = JSON.parse(
              frame.materials.find((item) => item.origin === 'runtime-view').text
            )
            childTiming = view.partitions.runtime.executionTime
            childEntered.resolve()
            if (mode !== 'complete') {
              await new Promise((resolve) => {
                if (signal.aborted) resolve()
                else signal.addEventListener('abort', resolve, { once: true })
              })
              signal.throwIfAborted()
            }
            yield { type: 'text', text: `Child complete\n${marker(frame)} done` }
          } else yield { type: 'text', text: `Parent complete\n${marker(frame)} done` }
          yield { type: 'finish', reason: 'stop' }
        },
      }
      const handle = await new WorkspaceSession({ shells, nodeExecutable: process.execPath }).open({
        sessionId: `budget-${mode}`,
        space: 'system',
        binding,
        person: ConversationFixturePerson,
        assertCurrent() {},
        dataDir: join(directory, 'state'),
        resourcesDir: join(directory, 'resources'),
        projects: [],
        handoff: null,
        shellRoot: directory,
        model,
        signal: controller.signal,
        confirmationMode: 'never-ask',
        showCommandOutput() {},
        showAgentEvent() {},
        showWidget() {},
      })
      t.after(async () => {
        await handle.close()
        await shells.dispose()
      })
      const deadline = mode === 'deadline' ? Date.now() + 3000 : undefined
      const events = []
      const pending = (async () => {
        for await (const event of handle.session.submit(
          'Delegate the controlled check',
          controller.signal,
          { deadline }
        ))
          events.push(event)
      })()
      await childEntered.promise
      const [worker] = JSON.parse(await readFile(join(directory, 'profiles.json'), 'utf8'))
      assert.equal(worker.name, 'worker')
      assert.equal(worker.timeoutMs, 14_400_000)
      assert.equal(worker.turns, Number.MAX_SAFE_INTEGER)
      assert.equal(worker.modelCalls, undefined)
      assert.equal(worker.modelTokens, undefined)
      if (mode === 'cancel') controller.abort()
      if (mode === 'deadline') assert.equal(childTiming.deadline, deadline)
      else assert(childTiming.remainingMs > 3 * 60 * 60 * 1000)
      await pending
      assert.equal(
        events.at(-1).status,
        mode === 'complete' ? 'completed' : 'cancelled',
        JSON.stringify(events.at(-1))
      )
      if (mode !== 'complete') assert.equal(childSignal.aborted, true)
    }
  )
}
