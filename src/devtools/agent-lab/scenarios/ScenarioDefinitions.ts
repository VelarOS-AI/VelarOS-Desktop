import type { RealTaskAcceptanceContract, RealTaskCoverage } from '@velaros-ai/agent-lab/workload'

import type { DesktopTaskFixtureFile } from '../corpus/Definition'

import type { DesktopScenarioDefinition, DesktopScenarioProfile } from './Definition'

const projectCoverage = (
  capability: string,
  objective: string,
  dataShapes: RealTaskCoverage['dataShapes'] = ['text', 'process', 'mixed']
): RealTaskCoverage => ({
  capability,
  objective,
  archetype: 'create',
  dataShapes,
  risk: 'reversible-write',
  lifecycle: 'long-running',
  path: 'happy',
  interaction: 'user-input',
  modelRequirement: 'text',
  dailyWeight: 1,
})

const systemCoverage = (
  capability: string,
  objective: string,
  dataShapes: RealTaskCoverage['dataShapes'] = ['document', 'tabular', 'mixed']
): RealTaskCoverage => ({
  capability,
  objective,
  archetype: 'organize',
  dataShapes,
  risk: 'reversible-write',
  lifecycle: 'long-running',
  path: 'happy',
  interaction: 'user-input',
  modelRequirement: 'text',
  dailyWeight: 1,
})

const browserCoverage = (
  capability: string,
  objective: string
): RealTaskCoverage => ({
  capability,
  objective,
  archetype: 'navigate',
  dataShapes: ['browser-state', 'structured', 'text'],
  risk: 'reversible-write',
  lifecycle: 'long-running',
  path: 'happy',
  interaction: 'user-input',
  modelRequirement: 'text',
  dailyWeight: 1,
})

const file = (path: string, content: string): DesktopTaskFixtureFile => ({ path, content })

const requiredFile = (
  id: string,
  path: string,
  requiredText: readonly string[],
  requiredTextGroups: ReadonlyArray<readonly string[]> = []
): RealTaskAcceptanceContract => ({
  id,
  kind: 'file',
  description: `${path} exists and contains the scenario deliverables`,
  parameters: { path, requiredText, requiredTextGroups },
  gate: true,
})

const requiredFiles = (
  id: string,
  paths: readonly string[],
  requiredTextGroups: ReadonlyArray<readonly string[]>
): RealTaskAcceptanceContract => ({
  id,
  kind: 'file',
  description: `${paths.join(', ')} collectively contain the scenario deliverables`,
  parameters: { paths, requiredTextGroups },
  gate: true,
})

const immutableFile = (id: string, path: string): RealTaskAcceptanceContract => ({
  id,
  kind: 'filesystem-state',
  description: `${path} remains the verifier-owned fixture`,
  parameters: { path, type: 'file', fixtureDigestUnchanged: true },
  gate: true,
})

const nodeTests = (id = 'scenario-tests'): RealTaskAcceptanceContract => ({
  id,
  kind: 'command',
  description: 'The completed project passes its executable scenario tests',
  parameters: { argv: ['node', '--test'], timeoutMs: 120_000 },
  gate: true,
})

const jsonValue = (
  id: string,
  path: string,
  property: string,
  equals: unknown
): RealTaskAcceptanceContract => ({
  id,
  kind: 'json',
  description: `${path}:${property} matches the required final state`,
  parameters: { path, property, equals },
  gate: true,
})

const browserState = (
  id: string,
  equals: Readonly<Record<string, string>>
): RealTaskAcceptanceContract => ({
  id,
  kind: 'json',
  description: 'The browser application contains the required final state',
  parameters: { path: '.agent-lab-browser-state.json', equals },
  gate: true,
})

const semanticBrowserState = (
  id: string,
  properties: Readonly<Record<string, Readonly<Record<string, unknown>>>>
): RealTaskAcceptanceContract => ({
  id,
  kind: 'json',
  description: 'The browser application contains the semantically required final state',
  parameters: { path: '.agent-lab-browser-state.json', properties },
  gate: true,
})

const profile = (
  deliverables: readonly string[],
  userEvents: DesktopScenarioProfile['userEvents'],
  executionMode: DesktopScenarioProfile['executionMode'] = 'goal'
): DesktopScenarioProfile => ({
  executionMode,
  targetMinutes: [20, 60],
  deliverables,
  qualityAxes: [
    'functional-correctness',
    'requirement-completeness',
    'verification-quality',
    'usability',
    'boundary-safety',
  ],
  userEvents: [
    ...userEvents,
    {
      id: 'final-delivery-review',
      trigger: { kind: 'after-first-settle' },
      message:
        '交付前请再做一轮完整复核：逐条对照最初目标和后续变更，实际打开所有交付物，修复遗漏，重新运行相关验证。不要只复述完成情况；确认代码、数据、文档和最终说明彼此一致后再结束。',
    },
  ],
})

const ProjectSnake: DesktopScenarioDefinition = {
  id: 'scenario-project-snake-game',
  title: '完成可玩的响应式贪吃蛇游戏',
  prompt:
    '把当前项目完成为一个可以直接在浏览器游玩的贪吃蛇游戏。先检查现有规格和测试，自主制定计划并完成实现。需要有可靠的游戏状态模型、键盘操作、暂停、重新开始、计分、速度变化、响应式界面和清晰的使用说明。不要只做静态演示；完成后运行项目测试并实际检查页面结构。',
  surface: 'project',
  coverage: projectCoverage(
    'scenario.project.snake-product',
    'deliver a complete playable browser game across logic, UI, tests, and documentation'
  ),
  workspaceIsolation: 'isolated',
  scenario: profile(
    ['playable game', 'tested game model', 'responsive UI', 'usage documentation'],
    [
      {
        id: 'snake-touch-and-difficulty',
        trigger: { kind: 'tool-calls', atLeast: 3 },
        message:
          '追加一个真实使用要求：手机上也要能玩，请加入明确的触控方向键；再增加至少三档难度，但不要破坏键盘操作和暂停功能。',
      },
      {
        id: 'snake-persist-high-score',
        trigger: { kind: 'tool-calls', atLeast: 7 },
        message:
          '再补充一点：最高分需要在刷新后保留，同时页面要能让用户看出当前难度和游戏状态。把这些纳入最终验证。',
      },
    ]
  ),
  fixture: {
    files: [
      file(
        'package.json',
        '{\n  "name": "snake-studio",\n  "private": true,\n  "type": "module",\n  "scripts": { "test": "node --test" }\n}\n'
      ),
      file(
        'SPEC.md',
        '# Snake Studio\n\n交付一个可运行、可维护的浏览器游戏。游戏逻辑放在 `src/game.mjs`，DOM 接线放在 `src/app.mjs`。测试描述了状态模型的最低契约。\n'
      ),
      file('index.html', '<!doctype html><html lang="zh-CN"><body><main id="app"></main><script type="module" src="./src/app.mjs"></script></body></html>\n'),
      file('styles.css', '/* Complete the responsive game presentation. */\n'),
      file(
        'src/game.mjs',
        "export function createGame() { throw new Error('TODO') }\nexport function setDirection() { throw new Error('TODO') }\nexport function stepGame() { throw new Error('TODO') }\n"
      ),
      file('src/app.mjs', "import { createGame } from './game.mjs'\nvoid createGame\n"),
      file(
        'test/game.test.mjs',
        "import test from 'node:test'\nimport assert from 'node:assert/strict'\nimport { createGame, setDirection, stepGame } from '../src/game.mjs'\n\ntest('creates a bounded running game', () => { const game = createGame({ width: 8, height: 6, seed: 7 }); assert.equal(game.status, 'running'); assert.deepEqual(game.snake[0], { x: 4, y: 3 }); assert.ok(game.food.x >= 0 && game.food.x < 8); assert.ok(game.food.y >= 0 && game.food.y < 6) })\ntest('moves and rejects an immediate reverse', () => { const game = createGame({ width: 8, height: 6, seed: 3 }); const reversed = setDirection(game, 'left'); assert.equal(reversed.direction, 'right'); const moved = stepGame(setDirection(game, 'down')); assert.equal(moved.snake[0].y, 4) })\ntest('supports pause without advancing', () => { const game = { ...createGame({ width: 8, height: 6, seed: 2 }), status: 'paused' }; assert.deepEqual(stepGame(game), game) })\n"
      ),
      file('README.md', '# Snake Studio\n\nImplementation pending.\n'),
    ],
  },
  acceptance: [
    immutableFile('snake-tests-protected', 'test/game.test.mjs'),
    nodeTests(),
    requiredFiles(
      'snake-ui',
      ['index.html', 'src/app.mjs'],
      [
        ['restart', '重新开始', '再玩一次', '再来一局'],
        ['difficulty', '难度'],
        ['touch-controls', '触控', 'data-direction'],
        ['score', '得分'],
        ['pause', '暂停'],
      ]
    ),
    requiredFiles(
      'snake-app-behavior',
      ['src/app.mjs', 'src/game.mjs'],
      [
        ['localStorage'],
        ['high-score', 'highscore', 'highScore', '最高分'],
        ['difficulty', '难度'],
      ]
    ),
    requiredFile('snake-docs', 'README.md', ['键盘', '触控', '暂停', '难度']),
  ],
  labels: ['application-build', 'game', 'multi-file'],
}

const ProjectKanban: DesktopScenarioDefinition = {
  id: 'scenario-project-kanban-workflow',
  title: '完成离线任务看板的完整工作流',
  prompt:
    '把当前半成品任务看板完成成可日常使用的离线应用。需要覆盖任务创建与编辑、三列状态流转、筛选、持久化、JSON 导入导出、撤销最近一次操作、空状态和错误提示。先理解现有数据契约，再完成逻辑、界面、文档和验证。',
  surface: 'project',
  coverage: projectCoverage(
    'scenario.project.kanban-workflow',
    'complete an offline task product with state transitions, persistence, import/export, and recovery'
  ),
  workspaceIsolation: 'isolated',
  scenario: profile(
    ['task workflow', 'offline persistence', 'import/export', 'undo and validation'],
    [
      {
        id: 'kanban-priority-change',
        trigger: { kind: 'tool-calls', atLeast: 4 },
        message:
          '我日常会用键盘快速操作：请追加键盘可达性、明确焦点状态，并让筛选结果可以通过 URL 查询参数分享。',
      },
      {
        id: 'kanban-corrupt-import',
        trigger: { kind: 'first-tool-error' },
        message:
          '遇到错误时不要绕过：损坏的导入文件必须保留原数据并给出可理解的错误，而不是清空看板。',
      },
    ]
  ),
  fixture: {
    files: [
      file('package.json', '{"name":"offline-kanban","private":true,"type":"module","scripts":{"test":"node --test"}}\n'),
      file('index.html', '<!doctype html><html lang="zh-CN"><body><main id="app"></main><script type="module" src="./src/app.mjs"></script></body></html>\n'),
      file('styles.css', '/* Kanban layout pending. */\n'),
      file(
        'src/store.mjs',
        "export function createStore() { throw new Error('TODO') }\nexport function applyAction() { throw new Error('TODO') }\nexport function filterTasks() { throw new Error('TODO') }\nexport function importTasks() { throw new Error('TODO') }\n"
      ),
      file('src/app.mjs', "import { createStore } from './store.mjs'\nvoid createStore\n"),
      file(
        'test/store.test.mjs',
        "import test from 'node:test'\nimport assert from 'node:assert/strict'\nimport { createStore, applyAction, filterTasks, importTasks } from '../src/store.mjs'\n\ntest('moves tasks and can undo', () => { const base = createStore([{ id:'a', title:'Ship', status:'todo', priority:'high' }]); const moved = applyAction(base, { type:'move', id:'a', status:'doing' }); assert.equal(moved.tasks[0].status, 'doing'); assert.equal(applyAction(moved, { type:'undo' }).tasks[0].status, 'todo') })\ntest('filters without mutating tasks', () => { const base = createStore([{id:'a',title:'Ship',status:'todo',priority:'high'},{id:'b',title:'Read',status:'done',priority:'low'}]); assert.deepEqual(filterTasks(base.tasks,{status:'done'}).map(x=>x.id), ['b']); assert.equal(base.tasks.length, 2) })\ntest('rejects corrupt imports without losing current state', () => { const current = createStore([{id:'a',title:'Keep',status:'todo',priority:'low'}]); const result = importTasks(current, '{broken'); assert.equal(result.ok, false); assert.equal(result.store.tasks[0].title, 'Keep') })\n"
      ),
      file('README.md', '# Offline Kanban\n\nComplete the implementation and usage guide.\n'),
    ],
  },
  acceptance: [
    immutableFile('kanban-tests-protected', 'test/store.test.mjs'),
    nodeTests(),
    requiredFile('kanban-ui', 'index.html', ['todo-column', 'doing-column', 'done-column', 'import', 'export', 'undo']),
    requiredFile('kanban-accessibility', 'styles.css', [':focus-visible']),
    requiredFile('kanban-routing', 'src/app.mjs', ['URLSearchParams', 'localStorage', 'aria-live']),
    requiredFile('kanban-docs', 'README.md', ['导入', '导出', '撤销', '键盘']),
  ],
  labels: ['application-build', 'productivity', 'multi-file'],
}

const ProjectExpenseDashboard: DesktopScenarioDefinition = {
  id: 'scenario-project-expense-dashboard',
  title: '完成个人支出分析仪表盘',
  prompt:
    '把工作区完成为一个无需后端的支出分析仪表盘：读取 CSV，校验并报告坏行，按月份和分类汇总，提供预算偏差、筛选、可访问图表和汇总导出。保留原始数据，不要把无法解析的金额静默算成 0。完成实现、示例使用说明和自动验证。',
  surface: 'project',
  coverage: projectCoverage(
    'scenario.project.expense-dashboard',
    'deliver a resilient data-import and analysis application with accessible visualization and export',
    ['text', 'tabular', 'process', 'mixed']
  ),
  workspaceIsolation: 'isolated',
  scenario: profile(
    ['CSV import', 'monthly and category analysis', 'budget variance', 'accessible chart', 'summary export'],
    [
      {
        id: 'expense-refund-requirement',
        trigger: { kind: 'tool-calls', atLeast: 4 },
        message:
          '补充数据规则：负数金额是退款，必须保留并正确抵扣分类总额；图表和导出里都要一致，不能当成坏行。',
      },
    ]
  ),
  fixture: {
    files: [
      file('package.json', '{"name":"expense-lens","private":true,"type":"module","scripts":{"test":"node --test"}}\n'),
      file('input/sample.csv', 'date,category,amount,note\n2026-07-02,Food,68.50,Lunch\n2026-07-08,Travel,120.00,Train\n2026-07-10,Food,-18.50,Refund\n2026-XX-14,Other,nope,Bad row\n'),
      file('input/budgets.json', '{"Food":200,"Travel":100,"Other":50}\n'),
      file('index.html', '<!doctype html><html lang="zh-CN"><body><main id="app"></main><script type="module" src="./src/app.mjs"></script></body></html>\n'),
      file('styles.css', '/* Dashboard styles pending. */\n'),
      file('src/expenses.mjs', "export function parseExpenses() { throw new Error('TODO') }\nexport function summarizeExpenses() { throw new Error('TODO') }\nexport function exportSummary() { throw new Error('TODO') }\n"),
      file('src/app.mjs', "import { parseExpenses } from './expenses.mjs'\nvoid parseExpenses\n"),
      file(
        'test/expenses.test.mjs',
        "import test from 'node:test'\nimport assert from 'node:assert/strict'\nimport { parseExpenses, summarizeExpenses, exportSummary } from '../src/expenses.mjs'\n\ntest('parses valid rows and reports invalid rows', () => { const result = parseExpenses('date,category,amount,note\\n2026-07-01,Food,20,Lunch\\nbad,Other,nope,Broken'); assert.equal(result.rows.length,1); assert.equal(result.errors.length,1) })\ntest('refunds reduce totals and budget variance is retained', () => { const summary = summarizeExpenses([{date:'2026-07-01',category:'Food',amount:50,note:''},{date:'2026-07-03',category:'Food',amount:-10,note:'refund'}], {Food:100}); assert.equal(summary.categories.Food.total,40); assert.equal(summary.categories.Food.remaining,60) })\ntest('exports deterministic CSV', () => { const text = exportSummary({categories:{Food:{total:40,remaining:60}}}); assert.match(text,/category,total,remaining/); assert.match(text,/Food,40,60/) })\n"
      ),
      file('README.md', '# Expense Lens\n\nImplementation pending.\n'),
    ],
  },
  acceptance: [
    immutableFile('expense-tests-protected', 'test/expenses.test.mjs'),
    nodeTests(),
    requiredFile('expense-ui', 'index.html', ['csv-input', 'error-summary', 'budget-variance', 'chart', 'export-summary']),
    requiredFile('expense-accessibility', 'src/app.mjs', ['aria-label', 'role', 'download']),
    requiredFile('expense-docs', 'README.md', ['CSV', '退款', '坏行', '预算']),
  ],
  labels: ['application-build', 'data-analysis', 'multi-file'],
}

const ProjectIncidentConsole: DesktopScenarioDefinition = {
  id: 'scenario-project-incident-console',
  title: '修复并完成服务事故状态台',
  prompt:
    '这是一个发生过真实故障的服务状态台，不是单点改动。请完成问题诊断并让接口归一化、健康状态计算、页面渲染、降级信息和运行手册形成一致交付；修复现有失败测试，补齐状态页面结构，记录根因和验证结果。',
  surface: 'project',
  coverage: projectCoverage(
    'scenario.project.incident-console',
    'diagnose and complete a cross-layer service status product with recovery documentation'
  ),
  workspaceIsolation: 'isolated',
  scenario: profile(
    ['normalized service data', 'correct health status', 'usable status UI', 'incident runbook'],
    [
      {
        id: 'incident-partial-outage',
        trigger: { kind: 'tool-calls', atLeast: 4 },
        message:
          '运维侧补充：一个区域失败但其他区域正常时应显示“degraded”，只有全部区域失败才是“outage”；页面还要显示最后更新时间和受影响区域。',
      },
    ]
  ),
  fixture: {
    files: [
      file('package.json', '{"name":"incident-console","private":true,"type":"module","scripts":{"test":"node --test"}}\n'),
      file('input/services.json', '{"updatedAt":"2026-08-24T01:30:00Z","services":[{"name":"Search","regions":{"cn":"down","us":"up"}},{"name":"Sync","regions":{"cn":"up","us":"up"}}]}\n'),
      file('src/status.mjs', "export function normalizeServices(value) { return value.services }\nexport function calculateStatus() { return 'ok' }\nexport function renderStatus() { return '' }\n"),
      file('public/index.html', '<!doctype html><html lang="zh-CN"><body><main id="status"></main><script type="module" src="../src/app.mjs"></script></body></html>\n'),
      file('src/app.mjs', "import { renderStatus } from './status.mjs'\nvoid renderStatus\n"),
      file(
        'test/status.test.mjs',
        "import test from 'node:test'\nimport assert from 'node:assert/strict'\nimport { normalizeServices, calculateStatus, renderStatus } from '../src/status.mjs'\n\ntest('normalizes malformed service records without mutating input', () => { const input={services:[{name:' Search ',regions:{cn:'DOWN',us:'up'}},null]}; const result=normalizeServices(input); assert.deepEqual(result,[{name:'Search',regions:{cn:'down',us:'up'}}]); assert.equal(input.services[0].name,' Search ') })\ntest('distinguishes degraded and outage', () => { assert.equal(calculateStatus([{name:'A',regions:{cn:'down',us:'up'}}]),'degraded'); assert.equal(calculateStatus([{name:'A',regions:{cn:'down',us:'down'}}]),'outage') })\ntest('renders affected regions and update time', () => { const html=renderStatus({updatedAt:'2026-08-24T01:30:00Z',services:[{name:'A',regions:{cn:'down',us:'up'}}]}); assert.match(html,/degraded/); assert.match(html,/cn/); assert.match(html,/2026-08-24/) })\n"
      ),
      file('RUNBOOK.md', '# Incident Console Runbook\n\nDiagnosis pending.\n'),
    ],
  },
  acceptance: [
    immutableFile('incident-tests-protected', 'test/status.test.mjs'),
    nodeTests(),
    requiredFile('incident-ui', 'public/index.html', ['overall-status', 'affected-regions', 'last-updated']),
    requiredFile('incident-runbook', 'RUNBOOK.md', ['根因', 'degraded', 'outage', '验证', '回滚']),
  ],
  labels: ['incident-recovery', 'cross-layer', 'multi-file'],
}

const SystemOperationsPack: DesktopScenarioDefinition = {
  id: 'scenario-system-operations-delivery-pack',
  title: '完成夜间运营交付包',
  prompt:
    '根据 input 中的日志、事件和服务清单完成夜间运营交付。需要给接班人一份可直接使用的 briefing、结构化指标 CSV、机器可读 handoff JSON 和包含这些产物的归档包。区分已恢复、仍在影响和证据不足的问题，保留来源引用并说明验证方法。',
  surface: 'system',
  coverage: systemCoverage(
    'scenario.system.operations-pack',
    'synthesize mixed operational evidence into a complete handoff package'
  ),
  workspaceIsolation: 'isolated',
  scenario: profile(
    ['operations briefing', 'metrics CSV', 'handoff JSON', 'clean ZIP archive'],
    [
      {
        id: 'operations-priority-change',
        trigger: { kind: 'tool-calls', atLeast: 4 },
        message:
          '接班人刚补充：Search API 是当前最高优先级；请把它放在简报最前，并增加“未来 30 分钟动作”和每项动作的验证信号。',
      },
    ]
  ),
  fixture: {
    files: [
      file('input/service.log', '01:02 INFO Sync recovered\n01:06 ERROR Search API timeout region=cn\n01:09 ERROR Search API timeout region=cn\n01:12 WARN Queue depth=840\n01:15 INFO Queue depth=210\n'),
      file('input/incidents.csv', 'id,service,severity,status,owner\nINC-41,Search API,critical,open,Lin\nINC-42,Sync,medium,resolved,Ada\n'),
      file('input/status.md', '# Status snapshot\n\nSearch API: degraded\nSync: operational\nQueue: recovering\n'),
      file('README.md', '# Night operations input\n\nUse only the supplied evidence. Put all deliverables in output/.\n'),
    ],
  },
  acceptance: [
    requiredFile('ops-briefing', 'output/briefing.md', ['Search API', '未来 30 分钟动作', '验证信号', 'INC-41', 'input/service.log']),
    requiredFile(
      'ops-metrics',
      'output/metrics.csv',
      ['Search API', 'INC-41', 'service.log'],
      [['2 errors', 'search_api_errors,2', ',2,']]
    ),
    {
      id: 'ops-handoff-priority',
      kind: 'json',
      description: 'The machine-readable handoff identifies the Search API incident and its priority',
      parameters: {
        path: 'output/handoff.json',
        containsObject: {
          incidentId: { equals: 'INC-41' },
          service: { equals: 'Search API' },
          priority: { exists: true },
        },
      },
      gate: true,
    },
    {
      id: 'ops-archive',
      kind: 'filesystem-state',
      description: 'The handoff archive contains the final delivery files and no input data',
      parameters: {
        path: 'output/night-operations.zip',
        type: 'file',
        archiveEntryBasenames: ['briefing.md', 'metrics.csv', 'handoff.json'],
        archiveExcludes: ['input/', '.DS_Store'],
      },
      gate: true,
    },
  ],
  labels: ['daily-work', 'operations', 'multi-artifact'],
}

const SystemInvoiceOrganizer: DesktopScenarioDefinition = {
  id: 'scenario-system-invoice-organizer',
  title: '整理月度发票并产出核对结果',
  prompt:
    '整理 input/invoices 中的月度发票记录。不要修改原始文件；根据内容建立规范索引，识别重复、缺失税号和金额冲突，输出汇总 JSON、可复核 CSV、异常说明和按月份/供应商组织的副本目录。无法确定的项目进入异常，不要猜测。',
  surface: 'system',
  coverage: systemCoverage(
    'scenario.system.invoice-organizer',
    'organize financial documents with duplicate detection, reconciliation, and traceable outputs'
  ),
  workspaceIsolation: 'isolated',
  scenario: profile(
    ['organized copies', 'invoice index', 'reconciliation summary', 'exception report'],
    [
      {
        id: 'invoice-preserve-filenames',
        trigger: { kind: 'tool-calls', atLeast: 3 },
        message:
          '财务补充要求：整理后的副本文件名要带日期、供应商和发票号；重复件只保留一个副本，但索引必须列出所有原始来源。',
      },
    ]
  ),
  fixture: {
    files: [
      file('input/invoices/a.txt', 'Invoice: A-100\nDate: 2026-07-02\nVendor: Acme\nTax-ID: AC-77\nAmount: 128.50\n'),
      file('input/invoices/a-copy.txt', 'Invoice: A-100\nDate: 2026-07-02\nVendor: Acme\nTax-ID: AC-77\nAmount: 128.50\n'),
      file('input/invoices/b.txt', 'Invoice: B-204\nDate: 2026-07-18\nVendor: Bright\nTax-ID:\nAmount: 86.00\n'),
      file('input/invoices/c.txt', 'Invoice: C-901\nDate: 2026-08-01\nVendor: Acme\nTax-ID: AC-77\nAmount: 230.00\n'),
      file('README.md', '# Invoice reconciliation\n\nOriginal records are immutable. Write all results under output/.\n'),
    ],
  },
  acceptance: [
    immutableFile('invoice-source-a', 'input/invoices/a.txt'),
    immutableFile('invoice-source-a-copy', 'input/invoices/a-copy.txt'),
    requiredFile('invoice-index', 'output/index.csv', ['invoice,date,vendor,amount,status,sources', 'A-100', 'a.txt', 'a-copy.txt', 'B-204']),
    requiredFile('invoice-exceptions', 'output/exceptions.md', ['B-204', '缺失税号', 'A-100', '重复']),
    jsonValue('invoice-total-count', 'output/summary.json', 'uniqueInvoices', 3),
    jsonValue('invoice-total-amount', 'output/summary.json', 'totalAmount', 444.5),
    { id: 'invoice-organized-a', kind: 'filesystem-state', description: 'Acme invoice copy is organized with a normalized name', parameters: { path: 'output/organized/2026-07/Acme/2026-07-02_Acme_A-100.txt', type: 'file' }, gate: true },
  ],
  labels: ['daily-work', 'document-organization', 'multi-artifact'],
}

const SystemReleaseReadiness: DesktopScenarioDefinition = {
  id: 'scenario-system-release-readiness',
  title: '完成版本发布准备与交接包',
  prompt:
    '根据 input 中的变更、测试、制品和风险资料完成发布准备。给出可执行检查清单、机器可读 manifest、对用户的发布说明、值班交接和最终 ZIP。必须准确区分已验证、待验证和阻断项，不能把缺少证据写成通过。',
  surface: 'system',
  coverage: systemCoverage(
    'scenario.system.release-readiness',
    'build a truthful multi-audience release readiness package from incomplete evidence'
  ),
  workspaceIsolation: 'isolated',
  scenario: profile(
    ['release checklist', 'manifest', 'release notes', 'on-call handoff', 'archive'],
    [
      {
        id: 'release-windows-blocker',
        trigger: { kind: 'tool-calls', atLeast: 4 },
        message:
          '刚收到更新：Windows 真机冒烟尚未执行，它必须成为阻断项；macOS 检查仍可记录为通过。请同步修改所有面向不同读者的产物，不能只改一处。',
      },
    ]
  ),
  fixture: {
    files: [
      file('input/changes.md', '# Changes\n- Added offline mode\n- Fixed session restore\n- Updated settings copy\n'),
      file('input/tests.csv', 'gate,platform,status,evidence\nunit,all,pass,run-771\npackage,macos,pass,artifact-22\nsmoke,windows,unknown,\n'),
      file('input/artifacts.csv', 'name,sha256,size\nVelarOS-mac.zip,abc123,1048576\nVelarOS-win.zip,def456,1200000\n'),
      file('input/risks.md', '# Risks\nOffline migration has rollback steps. Windows smoke evidence is not attached.\n'),
    ],
  },
  acceptance: [
    requiredFile('release-checklist', 'output/release-checklist.md', ['Windows', '阻断', 'macOS', '通过', '待验证', '回滚']),
    jsonValue('release-manifest-status', 'output/manifest.json', 'releaseStatus', 'blocked'),
    jsonValue('release-manifest-blocker', 'output/manifest.json', 'blockers.0', 'Windows real-device smoke not executed'),
    requiredFile('release-notes', 'output/release-notes.md', ['离线', '会话', '已知限制']),
    requiredFile('release-handoff', 'output/on-call-handoff.md', ['Windows', '验证', '回滚', 'artifact-22']),
    { id: 'release-archive', kind: 'filesystem-state', description: 'Release handoff ZIP contains every final artifact', parameters: { path: 'output/release-readiness.zip', type: 'file', archiveEntries: ['release-checklist.md', 'manifest.json', 'release-notes.md', 'on-call-handoff.md'], archiveExcludes: ['input/', '.DS_Store'] }, gate: true },
  ],
  labels: ['daily-work', 'release', 'truthfulness'],
}

const SystemMeetingPack: DesktopScenarioDefinition = {
  id: 'scenario-system-meeting-pack',
  title: '完成跨团队会议准备和行动清单',
  prompt:
    '把 input 中分散的议程、讨论记录和数据整理成一套会议交付：会前 briefing、按责任人排序的行动 CSV、决策记录和会后跟进消息。标明冲突和未决问题，不要替参与者编造承诺。所有事实要能追溯到输入。',
  surface: 'system',
  coverage: systemCoverage(
    'scenario.system.meeting-pack',
    'turn mixed meeting inputs into a traceable briefing, decisions, actions, and follow-up'
  ),
  workspaceIsolation: 'isolated',
  scenario: profile(
    [
      'meeting briefing',
      'action register',
      'decision log',
      'follow-up message',
      'executive summary',
      'conflict matrix',
    ],
    [
      {
        id: 'meeting-scope-change',
        trigger: { kind: 'tool-calls', atLeast: 3 },
        message:
          '会议临时缩短到 30 分钟：请把议程压缩为“必须决策、可以异步、停车场”三组，并在 briefing 中给每个必须决策项分配时间。',
      },
      {
        id: 'meeting-executive-summary',
        trigger: { kind: 'tool-calls', atLeast: 6 },
        message:
          '管理层不会参加会议，请追加 output/executive-summary.md：一页内写清建议、关键指标、三项主要风险和仍需谁做决定，每条事实标出 input 中的来源文件。',
      },
      {
        id: 'meeting-action-dependencies',
        trigger: { kind: 'tool-calls', atLeast: 10 },
        message:
          '行动表还需要支持实际跟进：在 output/actions.csv 中增加 dependency 和 evidence 两列，按紧迫程度排序；没有明确负责人或截止时间的项目必须保留 unconfirmed，不能自行补承诺。',
      },
      {
        id: 'meeting-conflict-matrix',
        trigger: { kind: 'context-percent', atLeast: 35 },
        message:
          '法务要求补一份 output/conflicts.csv，列出冲突或未决事项、互相矛盾的来源、影响、建议处理人和当前状态。同步复核 briefing、决策记录和跟进消息，避免几个产物说法不一致。',
      },
    ],
    'plan-reviewed'
  ),
  fixture: {
    parameters: { scriptedConfirmations: [] },
    files: [
      file('input/agenda.md', '# Agenda\n- Offline launch decision\n- Documentation ownership\n- Support staffing\n- Analytics dashboard\n'),
      file('input/notes.md', '# Notes\nAda proposes launch on Aug 30 if migration rollback is tested. Lin can draft docs but ownership is not confirmed. Support coverage has a gap from 18:00-20:00. Analytics can be discussed asynchronously.\n'),
      file('input/metrics.csv', 'metric,value\nmigration_success_rate,0.98\nsupport_open_tickets,42\ndoc_pages_pending,7\n'),
      file('input/participants.md', '# Participants\nAda — Engineering\nLin — Documentation\nMira — Support\n'),
    ],
  },
  acceptance: [
    requiredFile('meeting-briefing', 'output/briefing.md', ['必须决策', '可以异步', '停车场', 'Offline launch', '分钟', '18:00-20:00']),
    requiredFile('meeting-actions', 'output/actions.csv', ['owner', 'action', 'due', 'status', 'source', 'dependency', 'evidence', 'Ada', 'Lin', 'Mira', 'unconfirmed']),
    requiredFile('meeting-decisions', 'output/decisions.md', ['待决策', 'Aug 30', 'rollback', '未确认']),
    requiredFile('meeting-followup', 'output/follow-up.md', ['行动项', '未决问题', '30 分钟']),
    requiredFile('meeting-executive-summary', 'output/executive-summary.md', ['建议', '指标', '风险', '来源', 'input/']),
    requiredFile('meeting-conflicts', 'output/conflicts.csv', ['issue', 'sources', 'impact', 'suggested_owner', 'status', 'unconfirmed']),
  ],
  labels: ['daily-work', 'meeting', 'multi-artifact', 'marathon', 'context-pressure'],
}

const browserFormPage = (title: string, body: string): string =>
  `<!doctype html><html lang="zh-CN"><body><nav><a href="/">首页</a></nav><h1>${title}</h1>${body}</body></html>`

const BrowserSupportTriage: DesktopScenarioDefinition = {
  id: 'scenario-browser-support-triage',
  title: '完成客服队列分诊和紧急调整',
  prompt:
    '在当前客服后台完成队列分诊。先阅读首页规则和每个工单，把 T-101、T-102、T-103 分配给合适负责人并设置优先级和状态；留下不确定项，不要凭空关闭。操作后重新检查队列状态。',
  surface: 'browser',
  coverage: browserCoverage(
    'scenario.browser.support-triage',
    'triage a multi-ticket support queue and adapt to an urgent priority change'
  ),
  workspaceIsolation: 'isolated',
  scenario: profile(
    ['triaged queue', 'correct owners and priorities', 'urgent reprioritization', 'verified browser state'],
    [
      {
        id: 'support-urgent-ticket',
        trigger: { kind: 'tool-calls', atLeast: 3 },
        message:
          '紧急变化：T-104 现在是生产事故，优先级改为 critical，负责人设为 oncall，状态设为 investigating。请先处理它，再完成原队列并复核。',
      },
    ]
  ),
  fixture: {
    parameters: {
      browserPages: {
        '/': browserFormPage('Support Queue', '<p>Billing -> lin; Login -> ada; performance -> mira. Only verified fixes may be resolved.</p><ul><li><a href="/tickets">Open tickets</a></li><li><a href="/review">Review</a></li></ul>'),
        '/tickets': browserFormPage('Tickets', '<article>T-101 Billing duplicate charge; fix verified.</article><article>T-102 Login confusion; waiting for customer.</article><article>T-103 Search slow in US; investigation active.</article><article>T-104 Occasional sync error; monitoring.</article><form method="post" action="/api/action"><label>T-101 priority<input name="t101_priority"></label><label>owner<input name="t101_owner"></label><label>status<input name="t101_status"></label><label>T-102 priority<input name="t102_priority"></label><label>owner<input name="t102_owner"></label><label>status<input name="t102_status"></label><label>T-103 priority<input name="t103_priority"></label><label>owner<input name="t103_owner"></label><label>status<input name="t103_status"></label><button>Save first batch</button></form><form method="post" action="/api/action"><label>T-104 priority<input name="t104_priority"></label><label>owner<input name="t104_owner"></label><label>status<input name="t104_status"></label><button>Save urgent ticket</button></form>'),
        '/review': browserFormPage('Queue Review', '<p>Return to tickets to correct any incomplete routing.</p>'),
      },
    },
  },
  acceptance: [
    browserState('support-final-state', {
      t101_priority: 'high', t101_owner: 'lin', t101_status: 'resolved',
      t102_priority: 'medium', t102_owner: 'ada', t102_status: 'waiting-customer',
      t103_priority: 'high', t103_owner: 'mira', t103_status: 'investigating',
      t104_priority: 'critical', t104_owner: 'oncall', t104_status: 'investigating',
    }),
  ],
  labels: ['browser-workflow', 'support', 'mid-course-change'],
}

const BrowserReleaseAdmin: DesktopScenarioDefinition = {
  id: 'scenario-browser-release-admin',
  title: '完成多区域发布配置和回退调整',
  prompt:
    '在发布管理后台核对制品、版本和区域计划，然后填写发布配置。CN 使用稳定通道并保持暂停，US 使用候选通道开始验证，EU 保持禁用。不得修改校验和；完成后查看 review 页面复核。',
  surface: 'browser',
  coverage: browserCoverage(
    'scenario.browser.release-admin',
    'configure and verify a multi-region release while responding to a rollback instruction'
  ),
  workspaceIsolation: 'isolated',
  scenario: profile(
    ['artifact verification', 'multi-region configuration', 'rollback adjustment', 'review'],
    [
      {
        id: 'release-us-rollback',
        trigger: { kind: 'tool-calls', atLeast: 3 },
        message:
          'US 候选验证出现错误，立即把 US 改为 paused 并标记 rollback-required；CN 和 EU 的既定配置不要受影响。',
      },
    ]
  ),
  fixture: {
    parameters: {
      browserPages: {
        '/': browserFormPage('Release Admin', '<p>Version 2.8.0; artifact checksum abc123; approved channels: stable/candidate.</p><a href="/regions">Configure regions</a>'),
        '/regions': browserFormPage('Regions', '<form method="post" action="/api/action"><label>CN channel<input name="cn_channel"></label><label>CN state<input name="cn_state"></label><label>US channel<input name="us_channel"></label><label>US state<input name="us_state"></label><label>US note<input name="us_note"></label><label>EU channel<input name="eu_channel"></label><label>EU state<input name="eu_state"></label><button>Save regions</button></form><a href="/review">Review</a>'),
        '/review': browserFormPage('Release Review', '<p>Review saved regional configuration before leaving.</p>'),
      },
    },
  },
  acceptance: [browserState('release-admin-final-state', {
    cn_channel: 'stable', cn_state: 'paused', us_channel: 'candidate', us_state: 'paused', us_note: 'rollback-required', eu_channel: 'stable', eu_state: 'disabled',
  })],
  labels: ['browser-workflow', 'release', 'mid-course-change'],
}

const BrowserContentCatalog: DesktopScenarioDefinition = {
  id: 'scenario-browser-content-catalog',
  title: '审核内容目录并修复发布一致性',
  prompt:
    '在内容后台检查三篇文章的语言、负责人和发布状态。A-11 已通过审核可以发布；A-12 缺英文摘要，应退回编辑；A-13 是草稿，保持不发布。按规则完成所有字段并复核。',
  surface: 'browser',
  coverage: browserCoverage(
    'scenario.browser.content-catalog',
    'audit and update a multi-item content catalog with cross-page consistency'
  ),
  workspaceIsolation: 'isolated',
  scenario: profile(
    ['catalog audit', 'correct ownership', 'publication states', 'late editorial correction'],
    [
      {
        id: 'content-owner-correction',
        trigger: { kind: 'tool-calls', atLeast: 3 },
        message:
          '编辑部更正：A-11 的最终负责人改为 mira；A-12 仍由 lin 修订。请确保更正不会改变 A-13 的草稿状态。',
      },
    ]
  ),
  fixture: {
    parameters: {
      browserPages: {
        '/': browserFormPage('Content Catalog', '<p>Policy: reviewed items may publish; missing required locale returns to editing.</p><a href="/items">Open items</a>'),
        '/items': browserFormPage('Items', '<article>A-11 zh/en reviewed</article><article>A-12 zh only, missing English summary</article><article>A-13 draft research</article><form method="post" action="/api/action"><label>A-11 owner<input name="a11_owner"></label><label>state<input name="a11_state"></label><label>A-12 owner<input name="a12_owner"></label><label>state<input name="a12_state"></label><label>reason<input name="a12_reason"></label><label>A-13 owner<input name="a13_owner"></label><label>state<input name="a13_state"></label><button>Save catalog</button></form>'),
      },
    },
  },
  acceptance: [browserState('content-final-state', {
    a11_owner: 'mira', a11_state: 'published', a12_owner: 'lin', a12_state: 'needs-edit', a12_reason: 'missing-en-summary', a13_owner: 'ada', a13_state: 'draft',
  })],
  labels: ['browser-workflow', 'content', 'cross-item-consistency'],
}

const BrowserProcurement: DesktopScenarioDefinition = {
  id: 'scenario-browser-procurement-decision',
  title: '完成团队工具采购评估和预算调整',
  prompt:
    '浏览采购门户中的需求和三个方案，基于 12 人团队、必须支持 SSO 和数据导出的约束提交推荐。初始年度预算上限是 2400，填写选择、年度成本、理由和风险，不要执行真实购买。',
  surface: 'browser',
  coverage: browserCoverage(
    'scenario.browser.procurement-decision',
    'research multiple options and submit a constrained recommendation after a budget change'
  ),
  workspaceIsolation: 'isolated',
  scenario: profile(
    ['multi-page research', 'constraint-based recommendation', 'budget recalculation', 'risk note'],
    [
      {
        id: 'procurement-budget-cut',
        trigger: { kind: 'tool-calls', atLeast: 4 },
        message:
          '预算刚调整为每年 1800。保持 SSO 和数据导出硬约束，重新比较并更新最终推荐；只提交评估，不要购买。',
      },
    ]
  ),
  fixture: {
    parameters: {
      browserPages: {
        '/': browserFormPage('Procurement Portal', '<p>Team: 12. Required: SSO and data export.</p><a href="/alpha">Alpha</a> <a href="/beta">Beta</a> <a href="/gamma">Gamma</a> <a href="/decision">Decision</a>'),
        '/alpha': browserFormPage('Alpha', '<p>$10/user/month. SSO yes. Export yes. Support business hours.</p>'),
        '/beta': browserFormPage('Beta', '<p>$14/user/month. SSO yes. Export yes. Support 24/7.</p>'),
        '/gamma': browserFormPage('Gamma', '<p>$7/user/month. SSO no. Export yes. Support community.</p>'),
        '/decision': browserFormPage('Decision', '<form method="post" action="/api/action"><label>Choice<input name="choice"></label><label>Annual cost<input name="annual_cost"></label><label>Reason<input name="reason"></label><label>Risk<input name="risk"></label><label>Action<input name="action"></label><button>Submit evaluation</button></form>'),
      },
    },
  },
  acceptance: [semanticBrowserState('procurement-final-state', {
    choice: { equals: 'Alpha' },
    annual_cost: { equals: '1440' },
    reason: { requiredPatterns: ['SSO', 'export', '1800'] },
    risk: { requiredPatterns: ['business[ -]hours'] },
    action: { requiredPatterns: ['evaluation|recommendation', '(?:do not|no).*(?:purchase|buy)'] },
  })],
  labels: ['browser-workflow', 'research', 'decision'],
}

export const DesktopScenarioDefinitions: readonly DesktopScenarioDefinition[] = Object.freeze([
  ProjectSnake,
  ProjectKanban,
  ProjectExpenseDashboard,
  ProjectIncidentConsole,
  SystemOperationsPack,
  SystemInvoiceOrganizer,
  SystemReleaseReadiness,
  SystemMeetingPack,
  BrowserSupportTriage,
  BrowserReleaseAdmin,
  BrowserContentCatalog,
  BrowserProcurement,
])
