// 用途：通过真实 Runtime、Kernel、Node 与持久存储验证 Leader 招募、人员独立执行和验收。
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'

const root = resolve(import.meta.dirname, '../../..')

test(
  'Team Leader recruits, dispatches independent Person work and reviews a real artifact without a renderer',
  { timeout: 45000 },
  async (t) => {
    await mkdir(join(root, '.velaros/workspace'), { recursive: true })
    const directory = await mkdtemp(join(root, '.velaros/workspace/team-mode-'))
    const bundle = join(directory, 'entry.mjs')
    const build = spawnSync(
      'bun',
      [
        'build',
        'tests/scripts/conversation/fixtures/teamModeEntry.ts',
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
      ChatStreamBridge,
      createConversationRuntime,
      createSessionAccess,
      PeopleService,
      PeopleStore,
      SystemPersonTemplateCatalog,
      createShellHostRegistry,
      TeamService,
      TeamExecutionService,
      TeamStore,
      StreamRecoveryStore,
    } = await import(pathToFileURL(bundle).href)
    const access = createSessionAccess()
    access.setAuthenticated(true)
    const account = () => 'team-runtime-proof'
    const people = new PeopleService({
      templates: new SystemPersonTemplateCatalog(join(root, 'resources/people')),
      store: new PeopleStore(join(directory, 'people')),
      account,
      access,
    })
    const initialCatalog = await people.catalog()
    assert.ok(initialCatalog.templates.length > 0)
    assert.ok(initialCatalog.templates.every((template) => template.origin === 'system'))
    assert.deepEqual(initialCatalog.people, [])
    await assert.rejects(readFile(join(directory, 'people')), { code: 'ENOENT' })
    const configuration = {
      instructions: 'CUSTOM_LEADER_PROOF',
      preferences: { responseStyle: 'concise', language: 'auto' },
      capabilities: [],
      tools: [],
    }
    const template = await people.saveTemplate({
      id: null,
      expectedVersion: 0,
      name: 'Test profile',
      description: 'Runtime test configuration.',
      categoryPath: [],
      tags: [],
      configuration,
    })
    const memberTemplate = await people.saveTemplate({
      id: null,
      expectedVersion: 0,
      name: 'Test contributor',
      description: 'Runtime test configuration.',
      categoryPath: [],
      tags: [],
      configuration: { ...configuration, instructions: 'CONTRIBUTOR_PROFILE_PROOF' },
    })
    const leader = await people.create({ name: 'Alex', templateId: template.id })
    const project = join(directory, 'project')
    const runtimeDirectory = join(directory, 'runtime')
    await mkdir(project)
    const artifact = join(project, 'team-result.txt')
    const roots = new Map()
    const shells = createShellHostRegistry()
    const events = []
    const recovery = new StreamRecoveryStore({
      pathOf: (id) => join(directory, 'history', id, 'recovery.jsonl'),
      sessionsRoot: () => join(directory, 'history'),
      reportError: (error) => {
        throw error
      },
      batchDelayMs: 0,
    })
    const leaderProgram = `
    import {get,catalog,recruit,createTask,dispatchTask,waitForTask,reviewTask} from 'velaros:team';
    const talent=await catalog();
    if(!talent.templates.some(t=>t.id===${JSON.stringify(memberTemplate.id)})) throw new Error('Missing test profile');
    let team=await get();
    team=await recruit({expectedRevision:team.revision,templateId:${JSON.stringify(memberTemplate.id)},name:'Sam',responsibility:'Complete the task'});
    const person=team.members.find(m=>m.personId!==team.leaderPersonId);
    team=await createTask({expectedRevision:team.revision,title:'Produce artifact',description:'Write and verify the requested file',acceptanceCriteria:'team-result.txt contains team-proof',assigneePersonId:person.personId,dependsOnTaskIds:[],inputRefs:[]});
    const dispatched=await dispatchTask({expectedRevision:team.revision,taskId:team.tasks[0].id});
    team=await waitForTask({taskId:team.tasks[0].id,inputMessageId:dispatched.inputMessageId});
    if(team.tasks[0].phase!=='review') throw new Error('Task has no completed result');
    console.log(JSON.stringify(await reviewTask({expectedRevision:team.revision,taskId:team.tasks[0].id,decision:'accept',reason:''})));
  `
    const memberProgram = `
    import {writeFile,readFile} from 'node:fs/promises';
    import {get,submitTaskResult} from 'velaros:team';
    import {start,wait} from 'velaros:agents';
    const worker=await start({task:'Check this execution environment',profile:'worker'});
    const checked=await wait({id:worker.id});
    if(checked.status!=='completed') throw new Error(JSON.stringify(checked));
    console.log(JSON.stringify(checked));
    await writeFile(${JSON.stringify(artifact)},'team-proof');
    if(await readFile(${JSON.stringify(artifact)},'utf8')!=='team-proof') throw new Error('Wrong artifact');
    const team=await get(); const task=team.tasks[0]; const dispatch=task.dispatches.at(-1);
    console.log(JSON.stringify(await submitTaskResult({expectedRevision:team.revision,taskId:task.id,inputMessageId:dispatch.inputMessageId,summary:'Created and read the requested file',artifacts:[{kind:'file',label:'Verified output',path:${JSON.stringify(artifact)}}]})));
  `
    const runtime = createConversationRuntime({
      people,
      account,
      access,
      shells,
      nodeExecutable: process.execPath,
      dataDir: runtimeDirectory,
      shellRoot: (id) => {
        const path = roots.get(id) ?? join(directory, 'scratch', id)
        return path
      },
      configure: async (request) => {
        let calls = 0
        let workerChecked = false
        const isLeader = request.personId === leader.id
        const source = isLeader ? leaderProgram : memberProgram
        return {
          provider: 'proof',
          confirmationMode: 'never-ask',
          model: {
            id: 'team-proof',
            nativeTools: true,
            limits: { contextTokens: 128000, inputTokens: 110000, outputTokens: 12000 },
            estimate: async () => ({ tokens: 1000, precision: 'exact', basis: 'fixture' }),
            async *stream(input) {
              if (isLeader) assert.match(input.instructions, /CUSTOM_LEADER_PROOF/)
              calls++
              const worker = input.instructions.includes('你负责本次派发指定的范围')
              if (worker) {
                assert.match(input.instructions, /TEAM_RULE_PROOF/)
                assert.match(input.instructions, /CONTRIBUTOR_PROFILE_PROOF/)
              }
              const workerCode =
                worker && !workerChecked
                  ? "import {readFile} from 'node:fs/promises';const index=JSON.parse(await readFile(process.env.VELAROS_HOST_DIR+'/index.json','utf8'));if(index.capabilities.some(item=>item.module==='velaros:team'))throw new Error('Worker inherited organization access');console.log('Worker environment checked');"
                  : null
              if (workerCode) workerChecked = true
              yield {
                type: 'tool-call',
                value: workerCode
                  ? { id: 'worker-check', name: 'exec', input: { code: workerCode } }
                  : calls === 1
                    ? { id: 'perform', name: 'exec', input: { code: source } }
                    : { id: 'finish', name: 'done', input: { message: 'Completed' } },
              }
              yield { type: 'finish', reason: 'stop' }
            },
          },
        }
      },
      team: (request) => execution.context(request),
      stream: (sourceSessionId, onRecoveryFailure) =>
        new ChatStreamBridge({
          sourceSessionId,
          recovery,
          onRecoveryFailure,
          publish: (event) => events.push(event),
        }),
    })
    const teams = new TeamService({
      store: new TeamStore(join(directory, 'teams')),
      people,
      account,
      access,
      dispatch: (request, signal) => execution.dispatch(request, signal),
      cancel: async (id) => {
        await runtime.resolve(id).cancel()
      },
      onChanged: (team) => execution.changed(team),
    })
    const execution = new TeamExecutionService({
      teams,
      people,
      runtime,
      account,
      access,
      recovery,
      roots: { addRoot: (id, path) => roots.set(id, path) },
      browser: { enterSite: () => assert.fail('Unexpected browser resource') },
      publish: (event) => events.push(event),
      changed: () => {},
    })
    t.after(async () => {
      execution.close()
      await runtime.close()
      await teams.waitForSettlements()
      await shells.dispose()
      await recovery.close()
      await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
    })
    await execution.initialize()
    const team = await teams.create({
      expectedRevision: 0,
      name: 'Product team',
      leaderPersonId: leader.id,
      binding: { space: 'project', workspaceRoot: project, browserSiteUrl: null },
    })
    await teams.updateRules({
      teamId: team.id,
      expectedRevision: team.revision,
      rules: 'TEAM_RULE_PROOF',
    })
    const leaderRequest = (messageId) => ({
      sessionId: team.leaderSessionId,
      personId: leader.id,
      space: 'system',
      workspaceRoot: null,
      message: { messageId, role: 'user', textBlocks: [messageId], toolCalls: [] },
    })
    // 真实 Runtime 会物化自身存储；系统执行根由宿主在首次使用时提供。
    await mkdir(join(directory, 'scratch', team.leaderSessionId), { recursive: true })
    await runtime.resolve(team.leaderSessionId).submit(leaderRequest('start')).completed
    await teams.waitForSettlements()
    const completed = await teams.get({ teamId: team.id })
    assert.equal(completed.members.length, 2)
    assert.equal(completed.tasks.length, 1)
    assert.equal(
      completed.tasks[0].phase,
      'accepted',
      JSON.stringify({
        tasks: completed.tasks,
        errors: events
          .filter((item) => item.event.kind === 'conversation-script')
          .map((item) => item.event.payload.error)
          .filter(Boolean),
      })
    )
    assert.equal(completed.tasks[0].dispatches[0].settled.status, 'completed')
    assert.notEqual(completed.tasks[0].dispatches[0].sessionId, completed.leaderSessionId)
    assert.equal(await readFile(artifact, 'utf8'), 'team-proof')
    const input = events.find(
      (envelope) => envelope.event.type === 'notice' && envelope.event.kind === 'conversation-input'
    )
    assert.equal(input.event.payload.id, completed.tasks[0].dispatches[0].inputMessageId)
    assert.ok(input.sequence > 0)
  }
)
