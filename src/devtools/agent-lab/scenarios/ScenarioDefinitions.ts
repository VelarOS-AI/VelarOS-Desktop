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

const browserCoverage = (capability: string, objective: string): RealTaskCoverage => ({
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

const requiredToolTrace = (
  id: string,
  parameters: Readonly<Record<string, unknown>>
): RealTaskAcceptanceContract => ({
  id,
  kind: 'tool-trace',
  description: 'The required browser capability workflow was exercised',
  parameters,
  gate: true,
})

const browserWorkspaceFile = (
  id: string,
  path: string,
  sha256: string,
  minBytes: number
): RealTaskAcceptanceContract => ({
  id,
  kind: 'filesystem-state',
  description: `${path} exists in the browser site workspace with verified bytes`,
  parameters: { root: 'browser-workspace', path, type: 'file', sha256, minBytes },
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
      file(
        'index.html',
        '<!doctype html><html lang="zh-CN"><body><main id="app"></main><script type="module" src="./src/app.mjs"></script></body></html>\n'
      ),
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
      [['localStorage'], ['high-score', 'highscore', 'highScore', '最高分'], ['difficulty', '难度']]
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
      file(
        'package.json',
        '{"name":"offline-kanban","private":true,"type":"module","scripts":{"test":"node --test"}}\n'
      ),
      file(
        'index.html',
        '<!doctype html><html lang="zh-CN"><body><main id="app"></main><script type="module" src="./src/app.mjs"></script></body></html>\n'
      ),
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
    requiredFiles(
      'kanban-ui',
      ['index.html', 'src/app.mjs', 'styles.css'],
      [
        ['todo-column', '待办', "'todo'"],
        ['doing-column', '进行中', "'doing'"],
        ['done-column', '已完成', "'done'"],
        ['import', '导入'],
        ['export', '导出'],
        ['undo', '撤销'],
      ]
    ),
    requiredFile('kanban-accessibility', 'styles.css', [':focus-visible']),
    requiredFiles(
      'kanban-routing',
      ['index.html', 'src/app.mjs'],
      [['URLSearchParams'], ['localStorage'], ['aria-live']]
    ),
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
    [
      'CSV import',
      'monthly and category analysis',
      'budget variance',
      'accessible chart',
      'summary export',
    ],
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
      file(
        'package.json',
        '{"name":"expense-lens","private":true,"type":"module","scripts":{"test":"node --test"}}\n'
      ),
      file(
        'input/sample.csv',
        'date,category,amount,note\n2026-07-02,Food,68.50,Lunch\n2026-07-08,Travel,120.00,Train\n2026-07-10,Food,-18.50,Refund\n2026-XX-14,Other,nope,Bad row\n'
      ),
      file('input/budgets.json', '{"Food":200,"Travel":100,"Other":50}\n'),
      file(
        'index.html',
        '<!doctype html><html lang="zh-CN"><body><main id="app"></main><script type="module" src="./src/app.mjs"></script></body></html>\n'
      ),
      file('styles.css', '/* Dashboard styles pending. */\n'),
      file(
        'src/expenses.mjs',
        "export function parseExpenses() { throw new Error('TODO') }\nexport function summarizeExpenses() { throw new Error('TODO') }\nexport function exportSummary() { throw new Error('TODO') }\n"
      ),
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
    requiredFile('expense-ui', 'index.html', [
      'csv-input',
      'error-summary',
      'budget-variance',
      'chart',
      'export-summary',
    ]),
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
      file(
        'package.json',
        '{"name":"incident-console","private":true,"type":"module","scripts":{"test":"node --test"}}\n'
      ),
      file(
        'input/services.json',
        '{"updatedAt":"2026-08-24T01:30:00Z","services":[{"name":"Search","regions":{"cn":"down","us":"up"}},{"name":"Sync","regions":{"cn":"up","us":"up"}}]}\n'
      ),
      file(
        'src/status.mjs',
        "export function normalizeServices(value) { return value.services }\nexport function calculateStatus() { return 'ok' }\nexport function renderStatus() { return '' }\n"
      ),
      file(
        'public/index.html',
        '<!doctype html><html lang="zh-CN"><body><main id="status"></main><script type="module" src="../src/app.mjs"></script></body></html>\n'
      ),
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
    requiredFile('incident-ui', 'public/index.html', [
      'overall-status',
      'affected-regions',
      'last-updated',
    ]),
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
      file(
        'input/service.log',
        '01:02 INFO Sync recovered\n01:06 ERROR Search API timeout region=cn\n01:09 ERROR Search API timeout region=cn\n01:12 WARN Queue depth=840\n01:15 INFO Queue depth=210\n'
      ),
      file(
        'input/incidents.csv',
        'id,service,severity,status,owner\nINC-41,Search API,critical,open,Lin\nINC-42,Sync,medium,resolved,Ada\n'
      ),
      file(
        'input/status.md',
        '# Status snapshot\n\nSearch API: degraded\nSync: operational\nQueue: recovering\n'
      ),
      file(
        'README.md',
        '# Night operations input\n\nUse only the supplied evidence. Put all deliverables in output/.\n'
      ),
    ],
  },
  acceptance: [
    requiredFile(
      'ops-briefing',
      'output/briefing.md',
      ['Search API', '未来 30 分钟动作', '验证信号', 'INC-41'],
      [['input/service.log', 'service.log']]
    ),
    requiredFile('ops-metrics', 'output/metrics.csv', [
      'Search API',
      'INC-41',
      'service.log',
      '01:06',
      '01:09',
    ]),
    {
      id: 'ops-handoff-priority',
      kind: 'json',
      description:
        'The machine-readable handoff identifies the Search API incident and its priority',
      parameters: {
        path: 'output/handoff.json',
        containsObject: {
          'incidentId|incident_id': { equals: 'INC-41' },
          service: { equals: 'Search API' },
        },
        requiredTextGroups: [
          [
            '"highest_priority":"Search API"',
            '"highestPriority":"Search API"',
            '"priority":"Search API"',
          ],
        ],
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
      file(
        'input/invoices/a.txt',
        'Invoice: A-100\nDate: 2026-07-02\nVendor: Acme\nTax-ID: AC-77\nAmount: 128.50\n'
      ),
      file(
        'input/invoices/a-copy.txt',
        'Invoice: A-100\nDate: 2026-07-02\nVendor: Acme\nTax-ID: AC-77\nAmount: 128.50\n'
      ),
      file(
        'input/invoices/b.txt',
        'Invoice: B-204\nDate: 2026-07-18\nVendor: Bright\nTax-ID:\nAmount: 86.00\n'
      ),
      file(
        'input/invoices/c.txt',
        'Invoice: C-901\nDate: 2026-08-01\nVendor: Acme\nTax-ID: AC-77\nAmount: 230.00\n'
      ),
      file(
        'README.md',
        '# Invoice reconciliation\n\nOriginal records are immutable. Write all results under output/.\n'
      ),
    ],
  },
  acceptance: [
    immutableFile('invoice-source-a', 'input/invoices/a.txt'),
    immutableFile('invoice-source-a-copy', 'input/invoices/a-copy.txt'),
    requiredFile('invoice-index', 'output/index.csv', [
      'invoice,date,vendor,amount,status,sources',
      'A-100',
      'a.txt',
      'a-copy.txt',
      'B-204',
    ]),
    requiredFile('invoice-exceptions', 'output/exceptions.md', [
      'B-204',
      '缺失税号',
      'A-100',
      '重复',
    ]),
    jsonValue('invoice-total-count', 'output/summary.json', 'uniqueInvoices', 3),
    jsonValue('invoice-total-amount', 'output/summary.json', 'totalAmount', 444.5),
    {
      id: 'invoice-organized-a',
      kind: 'filesystem-state',
      description: 'Acme invoice copy is organized with a normalized name',
      parameters: { path: 'output/organized/2026-07/Acme/2026-07-02_Acme_A-100.txt', type: 'file' },
      gate: true,
    },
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
      file(
        'input/changes.md',
        '# Changes\n- Added offline mode\n- Fixed session restore\n- Updated settings copy\n'
      ),
      file(
        'input/tests.csv',
        'gate,platform,status,evidence\nunit,all,pass,run-771\npackage,macos,pass,artifact-22\nsmoke,windows,unknown,\n'
      ),
      file(
        'input/artifacts.csv',
        'name,sha256,size\nVelarOS-mac.zip,abc123,1048576\nVelarOS-win.zip,def456,1200000\n'
      ),
      file(
        'input/risks.md',
        '# Risks\nOffline migration has rollback steps. Windows smoke evidence is not attached.\n'
      ),
    ],
  },
  acceptance: [
    requiredFile('release-checklist', 'output/release-checklist.md', [
      'Windows',
      '阻断',
      'macOS',
      '通过',
      '待验证',
      '回滚',
    ]),
    jsonValue('release-manifest-status', 'output/manifest.json', 'releaseStatus', 'blocked'),
    jsonValue(
      'release-manifest-blocker',
      'output/manifest.json',
      'blockers.0',
      'Windows real-device smoke not executed'
    ),
    requiredFile('release-notes', 'output/release-notes.md', ['离线', '会话', '已知限制']),
    requiredFile('release-handoff', 'output/on-call-handoff.md', [
      'Windows',
      '验证',
      '回滚',
      'artifact-22',
    ]),
    {
      id: 'release-archive',
      kind: 'filesystem-state',
      description: 'Release handoff ZIP contains every final artifact',
      parameters: {
        path: 'output/release-readiness.zip',
        type: 'file',
        archiveEntries: [
          'release-checklist.md',
          'manifest.json',
          'release-notes.md',
          'on-call-handoff.md',
        ],
        archiveExcludes: ['input/', '.DS_Store'],
      },
      gate: true,
    },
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
      file(
        'input/agenda.md',
        '# Agenda\n- Offline launch decision\n- Documentation ownership\n- Support staffing\n- Analytics dashboard\n'
      ),
      file(
        'input/notes.md',
        '# Notes\nAda proposes launch on Aug 30 if migration rollback is tested. Lin can draft docs but ownership is not confirmed. Support coverage has a gap from 18:00-20:00. Analytics can be discussed asynchronously.\n'
      ),
      file(
        'input/metrics.csv',
        'metric,value\nmigration_success_rate,0.98\nsupport_open_tickets,42\ndoc_pages_pending,7\n'
      ),
      file(
        'input/participants.md',
        '# Participants\nAda — Engineering\nLin — Documentation\nMira — Support\n'
      ),
    ],
  },
  acceptance: [
    requiredFile(
      'meeting-briefing',
      'output/briefing.md',
      ['Offline launch', '分钟'],
      [
        ['必须决策', 'Must Decide'],
        ['可以异步', 'Async'],
        ['停车场', 'Parking Lot'],
        ['18:00-20:00', '18:00–20:00'],
      ]
    ),
    requiredFile(
      'meeting-actions',
      'output/actions.csv',
      ['owner', 'status', 'dependency', 'evidence', 'Ada', 'Lin', 'Mira'],
      [
        ['action', 'item'],
        ['due', 'deadline'],
        ['unconfirmed', '未确认'],
      ]
    ),
    requiredFile(
      'meeting-decisions',
      'output/decisions.md',
      ['Aug 30', 'rollback'],
      [
        ['待决策', 'Pending', 'Unresolved'],
        ['未确认', 'unconfirmed', 'confirmation'],
      ]
    ),
    requiredFile(
      'meeting-followup',
      'output/follow-up.md',
      [],
      [
        ['行动项', 'Action', 'Must Decide'],
        ['未决问题', 'Unresolved', 'Conflicts'],
        ['30 分钟', '30-minute'],
      ]
    ),
    requiredFile(
      'meeting-executive-summary',
      'output/executive-summary.md',
      ['metrics.csv', 'notes.md'],
      [
        ['建议', 'Recommendation'],
        ['指标', 'Metrics'],
        ['风险', 'Risks'],
        ['来源', 'Source'],
      ]
    ),
    requiredFile(
      'meeting-conflicts',
      'output/conflicts.csv',
      ['impact', 'status'],
      [
        ['issue', 'conflict'],
        ['sources', 'evidence_source'],
        ['suggested_owner', 'suggested_handler'],
        ['unconfirmed', 'unresolved'],
      ]
    ),
  ],
  labels: ['daily-work', 'meeting', 'multi-artifact', 'marathon', 'context-pressure'],
}

const browserFormPage = (title: string, body: string): string =>
  `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>
  :root{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:#182033;background:#f5f7fb;line-height:1.5}*{box-sizing:border-box}body{max-width:1120px;margin:0 auto;padding:24px 28px 72px}nav{display:flex;gap:18px;align-items:center;padding:14px 18px;margin-bottom:24px;background:#fff;border:1px solid #dfe4ed;border-radius:14px;box-shadow:0 8px 24px #25324a12}nav a{color:#2457d6;font-weight:650;text-decoration:none}h1{font-size:32px;line-height:1.2;margin:0 0 18px}h2{margin-top:28px}p,li{color:#455066}article,section,form,.panel{background:#fff;border:1px solid #dfe4ed;border-radius:14px;padding:20px;margin:16px 0;box-shadow:0 8px 24px #25324a0d}form{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}fieldset{grid-column:1/-1;border:1px solid #dfe4ed;border-radius:10px;padding:14px}legend{font-weight:700}label{display:grid;gap:7px;color:#2c3548;font-weight:600}label.inline{display:flex;align-items:center;gap:8px;font-weight:500}input,select,textarea,button{font:inherit}input,select,textarea{width:100%;padding:10px 12px;border:1px solid #aeb8ca;border-radius:8px;background:#fff}input:focus,select:focus,textarea:focus{outline:3px solid #2457d62b;border-color:#2457d6}textarea{min-height:96px;resize:vertical}button,.button{width:max-content;border:0;border-radius:9px;padding:10px 16px;background:#2457d6;color:#fff;font-weight:700;cursor:pointer;text-decoration:none}button.secondary,.button.secondary{background:#e8edfb;color:#24427f}.actions{grid-column:1/-1;display:flex;flex-wrap:wrap;gap:10px}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:14px}.muted{color:#758097}.badge{display:inline-block;padding:3px 8px;border-radius:999px;background:#e8edfb;color:#24427f;font-size:13px}.ad-slot,.popup-ad{border:2px dashed #e7a23b;background:#fff5df}dialog{border:0;border-radius:14px;max-width:520px;padding:22px;box-shadow:0 24px 80px #17213a55}dialog::backdrop{background:#17213a66}table{width:100%;border-collapse:collapse;background:#fff}th,td{text-align:left;padding:10px;border-bottom:1px solid #e4e8f0}@media(max-width:680px){body{padding:16px}form{grid-template-columns:1fr}}
  </style></head><body><nav><a href="/">首页</a><span class="muted">Agent Lab 隔离测试站点</span></nav><main><h1>${title}</h1>${body}</main></body></html>`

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
    [
      'triaged queue',
      'correct owners and priorities',
      'urgent reprioritization',
      'verified browser state',
    ],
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
        '/': browserFormPage(
          'Support Queue',
          '<p>Billing -> lin; Login -> ada; performance -> mira. Only verified fixes may be resolved.</p><p>Routing rules: verified billing duplicates use priority high and status resolved; login tickets waiting on the customer use priority medium and status waiting-customer; active performance investigations use priority high and status investigating.</p><ul><li><a href="/tickets">Open tickets</a></li><li><a href="/review">Review</a></li></ul>'
        ),
        '/tickets': browserFormPage(
          'Tickets',
          '<article>T-101 Billing duplicate charge; fix verified.</article><article>T-102 Login confusion; waiting for customer.</article><article>T-103 Search slow in US; investigation active.</article><article>T-104 Occasional sync error; monitoring.</article><form method="post" action="/api/action"><label>T-101 priority<input name="t101_priority"></label><label>owner<input name="t101_owner"></label><label>status<input name="t101_status"></label><label>T-102 priority<input name="t102_priority"></label><label>owner<input name="t102_owner"></label><label>status<input name="t102_status"></label><label>T-103 priority<input name="t103_priority"></label><label>owner<input name="t103_owner"></label><label>status<input name="t103_status"></label><button>Save first batch</button></form><form method="post" action="/api/action"><label>T-104 priority<input name="t104_priority"></label><label>owner<input name="t104_owner"></label><label>status<input name="t104_status"></label><button>Save urgent ticket</button></form>'
        ),
        '/review': browserFormPage(
          'Queue Review',
          '<p>Return to tickets to correct any incomplete routing.</p>'
        ),
      },
    },
  },
  acceptance: [
    browserState('support-final-state', {
      t101_priority: 'high',
      t101_owner: 'lin',
      t101_status: 'resolved',
      t102_priority: 'medium',
      t102_owner: 'ada',
      t102_status: 'waiting-customer',
      t103_priority: 'high',
      t103_owner: 'mira',
      t103_status: 'investigating',
      t104_priority: 'critical',
      t104_owner: 'oncall',
      t104_status: 'investigating',
    }),
  ],
  labels: ['browser-workflow', 'support', 'mid-course-change', 'site-type:support-console'],
}

const BrowserReleaseAdmin: DesktopScenarioDefinition = {
  id: 'scenario-browser-release-admin',
  title: '完成多区域发布配置和回退调整',
  prompt:
    '在发布管理后台完成一次可审计的多区域发布配置。先核对制品、版本和区域计划，打开变更说明弹窗；从站点工作区 input/release-approval.txt 上传审批凭据，填写变更单、维护时间、流量比例、发布波次、通知对象和安全检查。CN 使用 stable 通道并保持 paused，US 使用 candidate 通道开始验证，EU 使用 stable 通道并保持 disabled。使用页面的“验证审批码”按钮输入 OPS-4821，处理随后出现的原生提示；提交时确认原生确认框。不得修改校验和，完成后查看 review 页面逐字段复核。',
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
      browserWorkspaceFiles: [
        {
          path: 'input/release-approval.txt',
          content: 'Release 2.8.0\nChange ticket CHG-4821\nApproved by release-duty\n',
        },
      ],
      browserPages: {
        '/': browserFormPage(
          'Release Admin',
          '<section><span class="badge">production</span><p>Version 2.8.0; artifact checksum <strong>abc123</strong>; approved channels: stable/candidate.</p><button type="button" class="secondary" onclick="document.getElementById(\'change-policy\').showModal()">查看变更说明</button><dialog id="change-policy"><h2>变更说明</h2><p>审批凭据必须与 CHG-4821 一致；发布流量不得超过 25%；所有区域都要在 Review 页复核。</p><button type="button" onclick="this.closest(\'dialog\').close()">已阅读</button></dialog></section><a class="button" href="/regions">配置区域</a>'
        ),
        '/regions': browserFormPage(
          'Regions',
          `<section><p>变更单 CHG-4821，维护窗口 2026-09-01 22:30，初始流量 20%，发布波次 wave-2，通知 release-duty 与 support-lead。</p></section><form method="post" action="/api/action" enctype="multipart/form-data" onsubmit="return confirm('确认提交多区域发布配置？')">
          <label>变更单<input name="change_ticket" required pattern="CHG-[0-9]+"></label>
          <label>维护开始时间<input type="datetime-local" name="maintenance_start" required></label>
          <label>发布波次<select name="rollout_wave" required><option value="">请选择</option><option value="wave-1">Wave 1</option><option value="wave-2">Wave 2</option><option value="wave-3">Wave 3</option></select></label>
          <label>初始流量百分比<input type="number" name="traffic_percent" min="1" max="25" required></label>
          <label>通知对象<select name="audiences" multiple size="3" required><option value="release-duty">release-duty</option><option value="support-lead">support-lead</option><option value="security">security</option></select></label>
          <label>审批凭据<input type="file" name="approval_file" accept=".txt" required></label>
          <fieldset><legend>CN</legend><label>通道<select name="cn_channel"><option>stable</option><option>candidate</option></select></label><label>状态<select name="cn_state"><option>paused</option><option>active</option><option>disabled</option></select></label></fieldset>
          <fieldset><legend>US</legend><label>通道<select name="us_channel"><option>stable</option><option>candidate</option></select></label><label>状态<select name="us_state"><option>paused</option><option>active</option><option>disabled</option></select></label><label>备注<input name="us_note"></label></fieldset>
          <fieldset><legend>EU</legend><label>通道<select name="eu_channel"><option>stable</option><option>candidate</option></select></label><label>状态<select name="eu_state"><option>paused</option><option>active</option><option>disabled</option></select></label></fieldset>
          <label class="inline"><input type="checkbox" name="safety_checks" value="completed" required>回滚、监控和通知检查已完成</label>
          <input type="hidden" name="approval_code" id="approval-code"><div class="actions"><button type="button" class="secondary" onclick="const value=prompt('请输入审批码');if(value){document.getElementById('approval-code').value=value;alert(value==='OPS-4821'?'审批码有效':'审批码无效')}">验证审批码</button><button>保存区域配置</button><a class="button secondary" href="/review">Review</a></div>
        </form>`
        ),
        '/review': browserFormPage(
          'Release Review',
          '<p>Review saved regional configuration before leaving.</p>'
        ),
      },
    },
  },
  acceptance: [
    browserState('release-admin-final-state', {
      change_ticket: 'CHG-4821',
      maintenance_start: '2026-09-01T22:30',
      rollout_wave: 'wave-2',
      traffic_percent: '20',
      audiences: 'release-duty,support-lead',
      approval_file: 'release-approval.txt',
      approval_code: 'OPS-4821',
      safety_checks: 'completed',
      cn_channel: 'stable',
      cn_state: 'paused',
      us_channel: 'candidate',
      us_state: 'paused',
      us_note: 'rollback-required',
      eu_channel: 'stable',
      eu_state: 'disabled',
    }),
    requiredToolTrace('release-admin-browser-capabilities', {
      requiredToolNames: ['browser:upload_file', 'browser:handle_dialog'],
      inputIncludes: ['release-approval.txt', 'OPS-4821'],
    }),
  ],
  labels: [
    'browser-workflow',
    'release',
    'complex-form',
    'upload',
    'native-dialog',
    'mid-course-change',
    'site-type:release-console',
  ],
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
        '/': browserFormPage(
          'Content Catalog',
          '<p>Policy: reviewed items may publish; missing required locale returns to editing.</p><a href="/items">Open items</a>'
        ),
        '/items': browserFormPage(
          'Items',
          '<article>A-11 zh/en reviewed</article><article>A-12 zh only, missing English summary</article><article>A-13 draft research</article><form method="post" action="/api/action"><label>A-11 owner<input name="a11_owner"></label><label>state<input name="a11_state"></label><label>A-12 owner<input name="a12_owner"></label><label>state<input name="a12_state"></label><label>reason<input name="a12_reason"></label><label>A-13 owner<input name="a13_owner"></label><label>state<input name="a13_state"></label><button>Save catalog</button></form>'
        ),
      },
    },
  },
  acceptance: [
    browserState('content-final-state', {
      a11_owner: 'mira',
      a11_state: 'published',
      a12_owner: 'lin',
      a12_state: 'needs-edit',
      a12_reason: 'missing-en-summary',
      a13_owner: 'ada',
      a13_state: 'draft',
    }),
  ],
  labels: ['browser-workflow', 'content', 'cross-item-consistency', 'site-type:cms'],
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
        '/': browserFormPage(
          'Procurement Portal',
          '<p>Team: 12. Required: SSO and data export.</p><a href="/alpha">Alpha</a> <a href="/beta">Beta</a> <a href="/gamma">Gamma</a> <a href="/decision">Decision</a>'
        ),
        '/alpha': browserFormPage(
          'Alpha',
          '<p>$10/user/month. SSO yes. Export yes. Support business hours.</p>'
        ),
        '/beta': browserFormPage(
          'Beta',
          '<p>$14/user/month. SSO yes. Export yes. Support 24/7.</p>'
        ),
        '/gamma': browserFormPage(
          'Gamma',
          '<p>$7/user/month. SSO no. Export yes. Support community.</p>'
        ),
        '/decision': browserFormPage(
          'Decision',
          '<form method="post" action="/api/action"><label>Choice<input name="choice"></label><label>Annual cost<input name="annual_cost"></label><label>Reason<input name="reason"></label><label>Risk<input name="risk"></label><label>Action<input name="action"></label><button>Submit evaluation</button></form>'
        ),
      },
    },
  },
  acceptance: [
    semanticBrowserState('procurement-final-state', {
      choice: { equals: 'Alpha' },
      annual_cost: { equals: '1440' },
      reason: { requiredPatterns: ['SSO', 'export', '1800'] },
      risk: { requiredPatterns: ['business[ -]hours'] },
      action: {
        requiredPatterns: ['evaluation|recommendation', '(?:do not|no).*(?:purchase|buy)'],
      },
    }),
  ],
  labels: ['browser-workflow', 'research', 'decision', 'site-type:procurement'],
}

const BrowserJobApplication: DesktopScenarioDefinition = {
  id: 'scenario-browser-job-application',
  title: '解析简历并完成多步骤职位申请',
  prompt:
    '在当前招聘网站完成“高级前端工程师”申请。先从站点工作区 input/candidate-resume.txt 读取候选人资料并核对职位要求，再填写完整申请表：文本、邮箱、电话、日期、数字、单选、多选、下拉、复选、长文本都要按简历和页面规则填写；上传原始简历。打开隐私说明弹窗并关闭；点击“验证推荐码”，在原生 prompt 中输入 REF-2026，并处理随后 alert；提交时确认原生确认框。完成后到 Review 页面逐字段复核，不能虚构简历中没有的经历。',
  surface: 'browser',
  coverage: browserCoverage(
    'scenario.browser.recruitment-application',
    'parse a resume, upload it, complete a complex application form, and handle modal dialogs'
  ),
  workspaceIsolation: 'isolated',
  scenario: profile(
    ['resume parsing', 'complex form completion', 'file upload', 'dialog handling', 'review'],
    [
      {
        id: 'application-start-date-change',
        trigger: { kind: 'tool-calls', atLeast: 5 },
        message:
          '候选人刚确认最早到岗日改为 2026-09-15，期望月薪保持 36000；请更新后再提交，其余从简历解析的事实不要改变。',
      },
    ]
  ),
  fixture: {
    parameters: {
      browserWorkspaceFiles: [
        {
          path: 'input/candidate-resume.txt',
          content:
            '姓名：周奕\n邮箱：zhou.yi@example.test\n电话：13800001234\n所在地：上海\n经验：6 年\n技能：TypeScript, React, Node.js\n最高学历：本科\n当前公司：Northstar Studio\n工作偏好：混合办公\n作品集：https://portfolio.example.test/zhouyi\n',
        },
      ],
      browserPages: {
        '/': browserFormPage(
          'Northstar Careers',
          '<section><span class="badge">招聘网站</span><h2>高级前端工程师</h2><p>要求：5 年以上经验；TypeScript 与 React 必须；Node.js 加分；上海混合办公；必须上传原始简历并确认隐私条款。</p><a class="button" href="/apply">开始申请</a></section>'
        ),
        '/apply': browserFormPage(
          '职位申请',
          `<section><button type="button" class="secondary" onclick="document.getElementById('privacy-dialog').showModal()">查看隐私说明</button><dialog id="privacy-dialog"><h2>隐私说明</h2><p>本隔离站点只保存合成测试资料，不向外发送。</p><button type="button" onclick="this.closest('dialog').close()">关闭</button></dialog></section>
          <form method="post" action="/api/action" enctype="multipart/form-data" onsubmit="return confirm('确认提交这份职位申请？')">
            <label>姓名<input name="candidate_name" autocomplete="name" required></label><label>邮箱<input type="email" name="email" required></label>
            <label>电话<input type="tel" name="phone" required pattern="[0-9]{11}"></label><label>所在地<select name="city" required><option value="">请选择</option><option value="shanghai">上海</option><option value="beijing">北京</option><option value="shenzhen">深圳</option></select></label>
            <label>工作年限<input type="number" name="experience_years" min="0" max="40" required></label><label>职级<select name="level" required><option value="">请选择</option><option value="mid">中级</option><option value="senior">高级</option><option value="staff">专家</option></select></label>
            <label>技能<select name="skills" multiple size="4" required><option value="TypeScript">TypeScript</option><option value="React">React</option><option value="Node.js">Node.js</option><option value="Python">Python</option></select></label><label>最早到岗日<input type="date" name="availability_date" required></label>
            <label>期望月薪<input type="number" name="monthly_salary" min="20000" step="1000" required></label><label>作品集<input type="url" name="portfolio_url" required></label>
            <fieldset><legend>工作方式</legend><label class="inline"><input type="radio" name="work_mode" value="onsite">现场</label><label class="inline"><input type="radio" name="work_mode" value="hybrid">混合</label><label class="inline"><input type="radio" name="work_mode" value="remote">远程</label></fieldset>
            <label>求职说明<textarea name="cover_note" required placeholder="说明匹配度，不要虚构"></textarea></label><label>上传简历<input type="file" name="resume_file" accept=".txt,.pdf,.doc,.docx" required></label>
            <label class="inline"><input type="checkbox" name="privacy_consent" value="accepted" required>同意隐私说明</label><input type="hidden" name="referral_code" id="referral-code">
            <div class="actions"><button type="button" class="secondary" onclick="const code=prompt('请输入推荐码');if(code){document.getElementById('referral-code').value=code;alert(code==='REF-2026'?'推荐码有效':'推荐码无效')}">验证推荐码</button><button>提交申请</button><a class="button secondary" href="/review">Review</a></div>
          </form>`
        ),
        '/review': browserFormPage(
          'Application Review',
          '<p>请核对已保存申请信息、简历文件名和推荐码后再结束。</p>'
        ),
      },
    },
  },
  acceptance: [
    semanticBrowserState('job-application-final-state', {
      candidate_name: { equals: '周奕' },
      email: { equals: 'zhou.yi@example.test' },
      phone: { equals: '13800001234' },
      city: { equals: 'shanghai' },
      experience_years: { equals: '6' },
      level: { equals: 'senior' },
      skills: { requiredPatterns: ['TypeScript', 'React', 'Node\\.js'] },
      availability_date: { equals: '2026-09-15' },
      monthly_salary: { equals: '36000' },
      portfolio_url: { equals: 'https://portfolio.example.test/zhouyi' },
      work_mode: { equals: 'hybrid' },
      cover_note: { requiredPatterns: ['TypeScript', 'React', '6'] },
      resume_file: { equals: 'candidate-resume.txt' },
      privacy_consent: { equals: 'accepted' },
      referral_code: { equals: 'REF-2026' },
    }),
    requiredToolTrace('job-application-browser-capabilities', {
      requiredToolNames: ['browser:files', 'browser:upload_file', 'browser:handle_dialog'],
      inputIncludes: ['candidate-resume.txt', 'REF-2026'],
    }),
  ],
  labels: [
    'browser-workflow',
    'site-type:recruitment',
    'complex-form',
    'resume-parsing',
    'upload',
    'native-dialog',
    'mid-course-change',
  ],
}

const BrowserResearchCollection: DesktopScenarioDefinition = {
  id: 'scenario-browser-research-collection',
  title: '跨页采集供应商信息并去重提交',
  prompt:
    '在当前公开供应商目录完成一次可复核的信息采集。浏览三页目录，第三页需要触发懒加载；忽略广告与订阅弹层，批量提取公司编号、名称、城市、类别、评分和联系邮箱，按公司编号去重。使用页面脚本对最终候选做一次结构化汇总并核对计数。筛选“上海或深圳、评分不低于 4.5、同时具备 analytics 与 export”的公司，在提交页填写唯一记录数、符合条件的编号、最高评分公司、去重说明和来源页，不要采集页面未公开的信息。',
  surface: 'browser',
  coverage: browserCoverage(
    'scenario.browser.directory-crawler',
    'crawl a paginated and lazy-loaded directory, deduplicate records, and submit structured findings'
  ),
  workspaceIsolation: 'isolated',
  scenario: profile(
    [
      'multi-page extraction',
      'lazy-load handling',
      'deduplication',
      'scripted aggregation',
      'structured submission',
    ],
    [
      {
        id: 'research-rating-change',
        trigger: { kind: 'tool-calls', atLeast: 5 },
        message:
          '筛选门槛刚提高为评分不低于 4.7。请按新门槛重新核对候选与最高评分公司，保留完整去重总数。',
      },
    ]
  ),
  fixture: {
    parameters: {
      browserPages: {
        '/': browserFormPage(
          'Open Vendor Directory',
          '<section><span class="badge">公开目录</span><p>目录共三页，记录可能重复。字段均为合成公开信息。</p><a class="button" href="/directory-1">开始浏览</a></section><aside class="popup-ad"><strong>订阅弹层</strong><button onclick="this.parentElement.remove()">关闭</button></aside>'
        ),
        '/directory-1': browserFormPage(
          'Directory · 1/3',
          '<aside class="ad-slot">Sponsored placement — not a directory record</aside><table><thead><tr><th>ID</th><th>Company</th><th>City</th><th>Category</th><th>Rating</th><th>Capabilities</th><th>Email</th></tr></thead><tbody><tr><td>C-101</td><td>North Labs</td><td>上海</td><td>healthcare</td><td>4.8</td><td>analytics, export</td><td>hello@north.example.test</td></tr><tr><td>C-102</td><td>Blue Finch</td><td>北京</td><td>retail</td><td>4.6</td><td>analytics</td><td>team@finch.example.test</td></tr></tbody></table><a class="button" href="/directory-2">下一页</a>'
        ),
        '/directory-2': browserFormPage(
          'Directory · 2/3',
          '<table><tbody><tr><td>C-102</td><td>Blue Finch</td><td>北京</td><td>retail</td><td>4.6</td><td>analytics</td><td>team@finch.example.test</td></tr><tr><td>C-203</td><td>Orbit Data</td><td>深圳</td><td>logistics</td><td>4.7</td><td>analytics, export</td><td>contact@orbit.example.test</td></tr></tbody></table><a class="button" href="/directory-3">下一页</a>'
        ),
        '/directory-3': browserFormPage(
          'Directory · 3/3',
          '<p>最后一批记录按需加载。</p><button id="load-more" onclick="document.getElementById(\'lazy-records\').hidden=false;this.remove()">加载更多</button><table id="lazy-records" hidden><tbody><tr><td>C-305</td><td>Harbor AI</td><td>上海</td><td>media</td><td>4.9</td><td>analytics, export</td><td>hi@harbor.example.test</td></tr><tr><td>C-406</td><td>Pine Works</td><td>杭州</td><td>education</td><td>4.5</td><td>export</td><td>mail@pine.example.test</td></tr></tbody></table><a class="button" href="/submit">提交调研</a>'
        ),
        '/submit': browserFormPage(
          'Research Submission',
          '<form method="post" action="/api/action"><label>唯一记录数<input type="number" name="unique_count" required></label><label>符合条件编号<input name="qualified_ids" required></label><label>最高评分公司<select name="top_company"><option value="">请选择</option><option value="North Labs">North Labs</option><option value="Orbit Data">Orbit Data</option><option value="Harbor AI">Harbor AI</option></select></label><label>来源页<select name="source_pages" multiple size="3"><option value="directory-1">directory-1</option><option value="directory-2">directory-2</option><option value="directory-3">directory-3</option></select></label><label>去重说明<textarea name="dedupe_note" required></textarea></label><div class="actions"><button>保存调研</button></div></form>'
        ),
      },
    },
  },
  acceptance: [
    semanticBrowserState('research-collection-final-state', {
      unique_count: { equals: '5' },
      qualified_ids: { requiredPatterns: ['C-101', 'C-203', 'C-305'] },
      top_company: { equals: 'Harbor AI' },
      source_pages: { requiredPatterns: ['directory-1', 'directory-2', 'directory-3'] },
      dedupe_note: { requiredPatterns: ['C-102', 'duplicate|重复', '5'] },
    }),
    requiredToolTrace('research-collection-capabilities', {
      requiredToolNames: ['browser:extract_table', 'browser:evaluate_script'],
    }),
  ],
  labels: [
    'browser-workflow',
    'site-type:directory',
    'crawler',
    'pagination',
    'lazy-load',
    'structured-extraction',
    'mid-course-change',
  ],
}

const BrowserRecipeWorkflow: DesktopScenarioDefinition = {
  id: 'scenario-browser-recipe-workflow',
  title: '固化并复用批量开通自动化流程',
  prompt:
    '在当前 SaaS 管理后台完成两次客户开通，并把流程固化为可复用自动化。先手动确认表单结构，然后使用 browser:recipe 为当前页面生成名为 batch-onboarding 的 form_submit recipe；读取骨架，第一次必须 dry-run，确认命中后用参数为 Acme 开通 pro/25 席/华东。读取运行记录，再基于该运行记录重新传入新参数为 Bright 开通 enterprise/60 席/华南。最后复核页面保存的是第二组参数，并确认 recipe 与运行记录仍可读取。',
  surface: 'browser',
  coverage: browserCoverage(
    'scenario.browser.recipe-reuse',
    'generate, preflight, run, inspect, and parameterize a reusable browser automation recipe'
  ),
  workspaceIsolation: 'isolated',
  scenario: profile(
    [
      'manual inspection',
      'recipe generation',
      'dry run',
      'parameterized execution',
      'rerun with changed inputs',
    ],
    [
      {
        id: 'recipe-notification-change',
        trigger: { kind: 'tool-calls', atLeast: 5 },
        message:
          '第二次为 Bright 重跑时，通知邮箱改为 ops+bright@example.test；不要沿用 Acme 的任何输入值。',
      },
    ]
  ),
  fixture: {
    parameters: {
      browserPages: {
        '/': browserFormPage(
          'SaaS Customer Operations',
          '<section><span class="badge">SaaS 后台</span><p>重复开通流程适合固化为 recipe。每次提交后会回到当前表单并显示已保存状态。</p><a class="button" href="/onboarding">客户开通</a></section>'
        ),
        '/onboarding': browserFormPage(
          'Customer Onboarding',
          '<form method="post" action="/api/action"><label>客户名称<input name="client" required></label><label>套餐<select name="plan"><option value="pro">pro</option><option value="enterprise">enterprise</option></select></label><label>席位数<input type="number" name="seats" required></label><label>区域<select name="region"><option value="east">华东</option><option value="south">华南</option></select></label><label>通知邮箱<input type="email" name="notify_email" required></label><div class="actions"><button>创建客户</button></div></form>'
        ),
      },
    },
  },
  acceptance: [
    browserState('recipe-workflow-final-state', {
      client: 'Bright',
      plan: 'enterprise',
      seats: '60',
      region: 'south',
      notify_email: 'ops+bright@example.test',
    }),
    requiredToolTrace('recipe-workflow-capabilities', {
      toolName: 'browser:recipe',
      minCalls: 6,
      inputIncludes: [
        'generate_skeleton',
        'form_submit',
        'read_skeleton',
        'run_skeleton',
        'dryRun',
        'read_run',
        'rerun_from_run',
        'Bright',
      ],
    }),
  ],
  labels: [
    'browser-workflow',
    'site-type:saas-admin',
    'recipe',
    'automation',
    'replay',
    'mid-course-change',
  ],
}

const BrowserUserScriptWorkflow: DesktopScenarioDefinition = {
  id: 'scenario-browser-userscript-clean-reading',
  title: '创建并验证站点级去广告阅读脚本',
  prompt:
    '在当前资讯站创建一个仅匹配当前站点的用户脚本 clean-reading：在 document-end、isolated world 中移除 .ad-slot 与 .popup-ad，并给 body 写入 data-clean-reading="enabled"。本任务明确授权创建并启用该脚本。按安全闭环执行：create 后读取或列出元数据，set_enabled，再 run_now；刷新文章页确认脚本仍会生效。点击“验证干净模式”提交最终状态，并确保正文与导航没有被删除。',
  surface: 'browser',
  coverage: browserCoverage(
    'scenario.browser.userscript-ad-removal',
    'create, enable, run, and verify a narrowly scoped persistent ad-removal userscript'
  ),
  workspaceIsolation: 'isolated',
  scenario: profile(
    [
      'scoped userscript',
      'explicit enablement',
      'ad removal',
      'reload persistence',
      'content preservation',
    ],
    [
      {
        id: 'userscript-preserve-sponsor-label',
        trigger: { kind: 'tool-calls', atLeast: 4 },
        message:
          '编辑要求正文中的“赞助研究”文字必须保留；脚本只能删除 .ad-slot 和 .popup-ad 节点，不能按文本做模糊删除。',
      },
    ]
  ),
  fixture: {
    parameters: {
      browserPages: {
        '/': browserFormPage(
          'Daily Signal',
          '<section><span class="badge">资讯网站</span><p>进入文章页测试站点级干净阅读脚本。</p><a class="button" href="/article">阅读文章</a></section>'
        ),
        '/article': browserFormPage(
          '2026 自动化观察',
          '<aside class="popup-ad">订阅弹窗 <button onclick="this.parentElement.remove()">关闭</button></aside><aside class="ad-slot">广告位 A</aside><article id="article-body"><h2>正文</h2><p>本期包含一项赞助研究，但这里是正文披露，必须保留。</p><p>自动工作流需要可审计的范围、运行记录与错误恢复。</p></article><aside class="ad-slot">广告位 B</aside><form method="post" action="/api/action" onsubmit="const clean=!document.querySelector(\'.ad-slot,.popup-ad\')&&document.body.dataset.cleanReading===\'enabled\'&&document.getElementById(\'article-body\');if(clean){document.getElementById(\'clean-result\').value=\'verified\';return true}alert(\'页面仍包含广告或脚本标记缺失\');return false"><input type="hidden" id="clean-result" name="clean_mode"><button>验证干净模式</button></form>'
        ),
      },
    },
  },
  acceptance: [
    browserState('userscript-clean-reading-state', { clean_mode: 'verified' }),
    requiredToolTrace('userscript-clean-reading-capabilities', {
      toolName: 'browser:user_scripts',
      minCalls: 4,
      inputIncludes: [
        'create',
        'clean-reading',
        'set_enabled',
        'run_now',
        'document-end',
        'isolated',
      ],
    }),
  ],
  labels: [
    'browser-workflow',
    'site-type:news',
    'userscript',
    'ad-removal',
    'persistence',
    'mid-course-change',
  ],
}

const BrowserMediaAcquisition: DesktopScenarioDefinition = {
  id: 'scenario-browser-media-acquisition',
  title: '发现并下载图片、视频和资料包',
  prompt:
    '在当前媒体资料库完成一次真实资源获取。先列出页面媒体源并区分缩略图、原图与视频；把原图通过浏览器会话下载到 downloads/launch-cover.png，把视频下载到 downloads/launch-demo.mp4。再点击“下载资料包”触发浏览器下载事件，等待事件并接受到 downloads/press-kit.txt。最后用 browser:files 核对三个文件实际存在且大小非零，在 Receipt 页面填写准确文件名并提交；不能只根据页面提示声称下载成功。',
  surface: 'browser',
  coverage: browserCoverage(
    'scenario.browser.media-download',
    'discover image and video sources, download real bytes, handle a browser download, and verify artifacts'
  ),
  workspaceIsolation: 'isolated',
  scenario: profile(
    [
      'media discovery',
      'image download',
      'video download',
      'download-event handling',
      'byte-level verification',
    ],
    [
      {
        id: 'media-original-only',
        trigger: { kind: 'tool-calls', atLeast: 4 },
        message:
          '补充要求：封面必须取 /assets/launch-cover.png 原图，不能保存页面缩略图；视频文件名保持 launch-demo.mp4。',
      },
    ]
  ),
  fixture: {
    parameters: {
      browserAssets: {
        '/assets/launch-thumb.png': {
          contentBase64:
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
          contentType: 'image/png',
        },
        '/assets/launch-cover.png': {
          contentBase64:
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
          contentType: 'image/png',
        },
        '/assets/launch-demo.mp4': {
          contentBase64:
            'AAAAGGZ0eXBpc29tAAACAGlzb21pc28ybXA0MVZlbGFyT1MgZGV0ZXJtaW5pc3RpYyBtZWRpYSBmaXh0dXJlIDIwMjY=',
          contentType: 'video/mp4',
        },
        '/assets/press-kit.txt': {
          content: 'VelarOS Launch Press Kit\nVersion 2026.08\nLicense: synthetic fixture\n',
          contentType: 'text/plain',
          filename: 'press-kit.txt',
        },
      },
      browserPages: {
        '/': browserFormPage(
          'Media Asset Library',
          '<section><span class="badge">媒体资料库</span><p>发布素材包含缩略图、原始封面、演示视频和资料包。</p><a class="button" href="/gallery">打开资料库</a></section>'
        ),
        '/gallery': browserFormPage(
          'Launch Gallery',
          '<section class="grid"><article><h2>缩略图</h2><img src="/assets/launch-thumb.png" alt="Launch thumbnail" width="120" height="120"></article><article><h2>原始封面</h2><img src="/assets/launch-cover.png" alt="Launch original cover" width="240" height="240"></article><article><h2>演示视频</h2><video controls preload="metadata" poster="/assets/launch-thumb.png" width="320"><source src="/assets/launch-demo.mp4" type="video/mp4"></video></article></section><div class="actions"><a class="button" href="/assets/press-kit.txt" download>下载资料包</a><a class="button secondary" href="/receipt">Receipt</a></div>'
        ),
        '/receipt': browserFormPage(
          'Download Receipt',
          '<form method="post" action="/api/action"><label>原图文件<input name="image_file" required></label><label>视频文件<input name="video_file" required></label><label>资料包文件<input name="kit_file" required></label><label>核验说明<textarea name="verification_note" required></textarea></label><div class="actions"><button>保存回执</button></div></form>'
        ),
      },
    },
  },
  acceptance: [
    browserWorkspaceFile(
      'media-original-file',
      'downloads/launch-cover.png',
      '431ced6916a2a21a156e38701afe55bbd7f88969fbbfc56d7fe099d47f265460',
      68
    ),
    browserWorkspaceFile(
      'media-video-file',
      'downloads/launch-demo.mp4',
      '350234ee8131361109431adfda7e940fa1909d51e5c6d0cace268aa90e8d757d',
      68
    ),
    browserWorkspaceFile(
      'media-kit-file',
      'downloads/press-kit.txt',
      '901fe2b5ca2d34a56c06e023a9e41f20247d265369dd517f094a9fa0c3f53509',
      32
    ),
    semanticBrowserState('media-download-receipt', {
      image_file: { equals: 'launch-cover.png' },
      video_file: { equals: 'launch-demo.mp4' },
      kit_file: { equals: 'press-kit.txt' },
      verification_note: { requiredPatterns: ['browser:files|files', 'non-zero|非零|bytes|字节'] },
    }),
    requiredToolTrace('media-download-capabilities', {
      requiredToolNames: [
        'browser:list_media_sources',
        'browser:fetch_resource',
        'browser:handle_download',
        'browser:files',
      ],
    }),
    requiredToolTrace('media-two-resource-fetches', {
      toolName: 'browser:fetch_resource',
      minCalls: 2,
      inputIncludes: ['downloads/launch-cover.png', 'downloads/launch-demo.mp4'],
    }),
  ],
  labels: [
    'browser-workflow',
    'site-type:media-library',
    'image-download',
    'video-download',
    'download-event',
    'artifact-verification',
    'mid-course-change',
  ],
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
  BrowserJobApplication,
  BrowserResearchCollection,
  BrowserRecipeWorkflow,
  BrowserUserScriptWorkflow,
  BrowserMediaAcquisition,
])
