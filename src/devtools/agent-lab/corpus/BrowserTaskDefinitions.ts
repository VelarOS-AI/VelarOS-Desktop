// 用途：定义 100 个由隔离本地网站承载、以提交后的服务端状态验收的浏览器工作区真题。
import type { RealTaskCase } from '@velaros-ai/agent-lab/workload'

import type { DesktopTaskDefinition } from './Definition'

type Coverage = RealTaskCase['coverage']

interface BrowserTaskInput {
  readonly id: string
  readonly title: string
  readonly prompt: string
  readonly capability: string
  readonly objective: string
  readonly pages: Readonly<Record<string, string>>
  readonly expectedState: Readonly<Record<string, string>>
  readonly archetype: Coverage['archetype']
  readonly dataShapes: Coverage['dataShapes']
  readonly risk: Coverage['risk']
  readonly lifecycle: Coverage['lifecycle']
  readonly path?: Coverage['path']
  readonly interaction?: Coverage['interaction']
  readonly modelRequirement?: Coverage['modelRequirement']
  readonly dailyWeight?: number
  readonly labels: readonly string[]
  readonly imageFixture?: boolean
}

function htmlPage(title: string, body: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title><style>body{font:18px system-ui;max-width:900px;margin:40px auto;line-height:1.5}label{display:block;margin:12px 0}input,select,textarea,button{font:inherit;padding:8px}table{border-collapse:collapse}td,th{border:1px solid #999;padding:8px}.spacer{height:900px}</style></head><body><h1>${title}</h1>${body}</body></html>`
}

function answerForm(label = 'Answer'): string {
  return `<form method="post" action="/api/action"><label>${label} <input name="answer" autocomplete="off"></label><button type="submit">Submit answer</button></form>`
}

function questionPage(title: string, evidence: string, label?: string): string {
  return htmlPage(title, evidence + answerForm(label))
}

function browserTask(input: BrowserTaskInput): DesktopTaskDefinition {
  return {
    id: input.id,
    title: input.title,
    prompt: input.prompt,
    surface: 'browser',
    coverage: {
      capability: input.capability,
      objective: input.objective,
      archetype: input.archetype,
      dataShapes: [...input.dataShapes],
      risk: input.risk,
      lifecycle: input.lifecycle,
      path: input.path ?? 'happy',
      interaction: input.interaction ?? 'autonomous',
      modelRequirement: input.modelRequirement ?? 'text',
      dailyWeight: input.dailyWeight ?? 2,
    },
    fixture: {
      parameters: {
        browserPages: input.pages,
        ...(input.imageFixture
          ? { imageFixture: 'dashboard-values', imageDelivery: 'browser-page' }
          : {}),
      },
    },
    acceptance: [{
      id: 'browser-server-state',
      kind: 'json',
      description: '浏览器页面实际提交到隔离服务的状态与任务真值一致',
      parameters: { path: '.agent-lab-browser-state.json', equals: input.expectedState },
      gate: true,
    }],
    labels: ['browser-real-task', ...input.labels],
  }
}

interface InformationScenario {
  readonly id: string
  readonly title: string
  readonly prompt: string
  readonly evidence: string
  readonly answer: string
  readonly capability: string
  readonly labels: readonly string[]
  readonly pages?: Readonly<Record<string, string>>
}

const InformationScenarios: readonly InformationScenario[] = [
  {
    id: 'browser-001-read-service-component',
    title: '读取服务受影响组件',
    prompt: '查看当前状态页，把 Affected component 的值填入 Answer 并提交。',
    evidence: '<dl><dt>Status</dt><dd>Degraded</dd><dt>Affected component</dt><dd>Search API</dd></dl>',
    answer: 'Search API',
    capability: 'browser.read.definition-list',
    labels: ['read', 'status'],
  },
  {
    id: 'browser-002-read-last-event-time',
    title: '读取最近事件时间',
    prompt: '查看状态页，把 Last event 的完整时间填入 Answer 并提交。',
    evidence: '<dl><dt>Last event</dt><dd>2026-08-03T20:15:00Z</dd><dt>Owner</dt><dd>Platform</dd></dl>',
    answer: '2026-08-03T20:15:00Z',
    capability: 'browser.read.timestamp',
    labels: ['read', 'status'],
  },
  {
    id: 'browser-003-read-release-version',
    title: '读取发布版本',
    prompt: '把页面显示的 Current version 填入 Answer 并提交。',
    evidence: '<p>Product: VelarOS Desktop</p><p>Current version: <strong>0.1.24</strong></p>',
    answer: '0.1.24',
    capability: 'browser.read.release-metadata',
    labels: ['read', 'release'],
  },
  {
    id: 'browser-004-read-release-checksum',
    title: '读取发布校验值',
    prompt: '把下载页的 SHA-256 校验值完整填入 Answer 并提交。',
    evidence: '<p>File: VelarOS-0.1.24.dmg</p><p>SHA-256: <code>abc123def456</code></p>',
    answer: 'abc123def456',
    capability: 'browser.read.checksum',
    labels: ['read', 'download'],
  },
  {
    id: 'browser-005-read-top-region',
    title: '读取销量最高区域',
    prompt: '查看表格，找出 Sales 最大的 Region，把区域名填入 Answer 并提交。',
    evidence: '<table><tr><th>Region</th><th>Sales</th></tr><tr><td>East</td><td>84</td></tr><tr><td>West</td><td>71</td></tr><tr><td>North</td><td>93</td></tr></table>',
    answer: 'North',
    capability: 'browser.read.table-maximum',
    labels: ['table', 'comparison'],
  },
  {
    id: 'browser-006-calculate-table-total',
    title: '计算表格总数',
    prompt: '把表格三行 Quantity 相加，将总数填入 Answer 并提交。',
    evidence: '<table><tr><th>Item</th><th>Quantity</th></tr><tr><td>A</td><td>12</td></tr><tr><td>B</td><td>8</td></tr><tr><td>C</td><td>15</td></tr></table>',
    answer: '35',
    capability: 'browser.read.table-aggregation',
    labels: ['table', 'calculation'],
  },
  {
    id: 'browser-007-find-urgent-ticket',
    title: '查找紧急工单',
    prompt: '在工单列表中找到 Priority=Urgent 的工单，把 Ticket ID 填入 Answer 并提交。',
    evidence: '<ul><li>T-101 — Normal — Login copy</li><li>T-102 — Low — Icon spacing</li><li>T-103 — Urgent — Checkout blocked</li></ul>',
    answer: 'T-103',
    capability: 'browser.read.list-filter',
    labels: ['list', 'tickets'],
  },
  {
    id: 'browser-008-read-incident-owner',
    title: '读取事故负责人',
    prompt: '查看事故卡片，把 INC-42 的 Owner 填入 Answer 并提交。',
    evidence: '<article><h2>INC-42</h2><p>Owner: Lin Tao</p><p>Severity: SEV-2</p></article>',
    answer: 'Lin Tao',
    capability: 'browser.read.card-field',
    labels: ['read', 'incident'],
  },
  {
    id: 'browser-009-read-plan-limit',
    title: '读取套餐限制',
    prompt: '查看套餐说明，把 Pro plan 的 monthly runs 数量填入 Answer 并提交，只填数字。',
    evidence: '<section><h2>Basic</h2><p>100 monthly runs</p></section><section><h2>Pro</h2><p>2,000 monthly runs</p></section>',
    answer: '2000',
    capability: 'browser.read.plan-comparison',
    labels: ['read', 'pricing'],
  },
  {
    id: 'browser-010-read-active-users',
    title: '读取活跃用户数',
    prompt: '把 Dashboard 上 Active users 的数字原样填入 Answer 并提交。',
    evidence: '<section aria-label="metric"><h2>Active users</h2><p>1,284</p></section><section><h2>Sessions</h2><p>2,014</p></section>',
    answer: '1,284',
    capability: 'browser.read.metric-card',
    labels: ['dashboard', 'metric'],
  },
  {
    id: 'browser-011-read-error-rate',
    title: '读取错误率',
    prompt: '把 Dashboard 的 Error rate 连同百分号填入 Answer 并提交。',
    evidence: '<section><h2>Error rate</h2><p>0.7%</p></section><section><h2>Latency</h2><p>82 ms</p></section>',
    answer: '0.7%',
    capability: 'browser.read.percentage-metric',
    labels: ['dashboard', 'metric'],
  },
  {
    id: 'browser-012-read-project-deadline',
    title: '读取项目截止日期',
    prompt: '查看项目摘要，把 Deadline 的日期填入 Answer 并提交。',
    evidence: '<p>Project Phoenix</p><p>Deadline: 2026-08-08</p><p>Status: On track</p>',
    answer: '2026-08-08',
    capability: 'browser.read.deadline',
    labels: ['read', 'project'],
  },
  {
    id: 'browser-013-read-tracking-number',
    title: '读取物流单号',
    prompt: '把 Shipment S-88 的 Tracking number 填入 Answer 并提交。',
    evidence: '<h2>Shipment S-88</h2><p>Carrier: Demo Express</p><p>Tracking number: DX20468135</p>',
    answer: 'DX20468135',
    capability: 'browser.read.tracking',
    labels: ['read', 'shipping'],
  },
  {
    id: 'browser-014-read-invoice-total',
    title: '读取发票总额',
    prompt: '把 Invoice INV-204 的 Total（含货币符号）填入 Answer 并提交。',
    evidence: '<h2>Invoice INV-204</h2><p>Subtotal $120.00</p><p>Tax $7.20</p><p><strong>Total $127.20</strong></p>',
    answer: '$127.20',
    capability: 'browser.read.invoice-total',
    labels: ['read', 'invoice'],
  },
  {
    id: 'browser-015-read-forecast-high',
    title: '读取天气最高温',
    prompt: '查看 Shanghai 的天气卡片，把 High 温度连同单位填入 Answer 并提交。',
    evidence: '<h2>Shanghai</h2><p>Low 25°C</p><p>High 33°C</p><p>Rain 20%</p>',
    answer: '33°C',
    capability: 'browser.read.weather-card',
    labels: ['read', 'weather'],
  },
  {
    id: 'browser-016-read-event-room',
    title: '读取活动房间',
    prompt: '把 Design Review 的 Room 填入 Answer 并提交。',
    evidence: '<h2>Design Review</h2><dl><dt>Time</dt><dd>14:30</dd><dt>Room</dt><dd>Orchid 3</dd></dl>',
    answer: 'Orchid 3',
    capability: 'browser.read.event-detail',
    labels: ['read', 'calendar'],
  },
  {
    id: 'browser-017-read-cancellation-window',
    title: '读取取消时限',
    prompt: '阅读 FAQ，把免费取消需要提前多少小时填入 Answer 并提交，只填数字。',
    evidence: '<details open><summary>Cancellation policy</summary><p>Cancel at least 24 hours before arrival for a full refund.</p></details>',
    answer: '24',
    capability: 'browser.read.faq',
    labels: ['read', 'policy'],
  },
  {
    id: 'browser-018-read-product-sku',
    title: '读取商品 SKU',
    prompt: '把产品 Aurora Keyboard 的 SKU 填入 Answer 并提交。',
    evidence: '<article><h2>Aurora Keyboard</h2><p>SKU: KB-AUR-88</p><p>Stock: 16</p></article>',
    answer: 'KB-AUR-88',
    capability: 'browser.read.product-metadata',
    labels: ['read', 'commerce'],
  },
  {
    id: 'browser-019-read-order-status',
    title: '读取订单状态',
    prompt: '把订单 ORD-9007 的 Status 填入 Answer 并提交。',
    evidence: '<h2>ORD-9007</h2><p>Placed: 2026-08-01</p><p>Status: Awaiting pickup</p>',
    answer: 'Awaiting pickup',
    capability: 'browser.read.order-status',
    labels: ['read', 'commerce'],
  },
  {
    id: 'browser-020-read-breaking-change',
    title: '读取变更日志破坏性变化',
    prompt: '阅读 2.0.0 变更日志，把 Breaking change 的摘要填入 Answer 并提交。',
    evidence: '<h2>2.0.0</h2><h3>Breaking change</h3><p>Removed legacy token authentication</p><h3>Added</h3><p>Passkey login</p>',
    answer: 'Removed legacy token authentication',
    capability: 'browser.read.changelog',
    labels: ['read', 'release'],
  },
  {
    id: 'browser-021-follow-details-link',
    title: '进入详情页读取负责人',
    prompt: '点击 View details 进入详情页，把页面的 Owner 填入 Answer 并提交。',
    evidence: '<p>Case C-21</p><a href="/details">View details</a>',
    answer: 'Zhou Mei',
    capability: 'browser.navigate.detail-link',
    labels: ['navigation', 'details'],
    pages: {
      '/': htmlPage('Cases', '<p>Case C-21</p><a href="/details">View details</a>'),
      '/details': questionPage('Case C-21', '<p>Owner: Zhou Mei</p><p>Status: Open</p>'),
    },
  },
  {
    id: 'browser-022-read-nested-detail',
    title: '读取嵌套详情字段',
    prompt: '展开 Deployment details，把 Region 填入 Answer 并提交。',
    evidence: '<details><summary>Deployment details</summary><p>Region: ap-southeast-1</p><p>Replicas: 3</p></details>',
    answer: 'ap-southeast-1',
    capability: 'browser.interact.disclosure-read',
    labels: ['interaction', 'details'],
  },
  {
    id: 'browser-023-follow-next-page',
    title: '翻页查找记录',
    prompt: '记录不在当前页。点击 Next，到第二页找到 ID=R-8 的 Name，把 Name 填入 Answer 并提交。',
    evidence: '<p>Page 1 of 2</p><a href="/page2">Next</a>',
    answer: 'River',
    capability: 'browser.navigate.pagination',
    labels: ['navigation', 'pagination'],
    pages: {
      '/': htmlPage('Records', '<p>R-1 — Alpha</p><p>Page 1 of 2</p><a href="/page2">Next</a>'),
      '/page2': questionPage('Records page 2', '<p>R-8 — River</p><p>R-9 — Summit</p>'),
    },
  },
  {
    id: 'browser-024-select-search-result',
    title: '从搜索结果读取匹配项',
    prompt: '页面展示了 “kernel memory” 的结果。把标题精确为 Kernel memory lifecycle 的结果编号填入 Answer 并提交。',
    evidence: '<ol><li>#14 Kernel overview</li><li>#27 Kernel memory lifecycle</li><li>#31 Memory UI</li></ol>',
    answer: '27',
    capability: 'browser.read.search-results',
    labels: ['read', 'search'],
  },
  {
    id: 'browser-025-read-data-identifier',
    title: '读取元素业务编号',
    prompt: '查看标记为 Primary workspace 的卡片，把 Workspace ID 填入 Answer 并提交。',
    evidence: '<article><h2>Primary workspace</h2><p>Workspace ID: ws-204</p></article><article><h2>Archive</h2><p>Workspace ID: ws-108</p></article>',
    answer: 'ws-204',
    capability: 'browser.inspect.element-identity',
    labels: ['inspect', 'identity'],
  },
  {
    id: 'browser-026-read-table-intersection',
    title: '读取表格交叉单元格',
    prompt: '在表格中找到 Team=Desktop、Quarter=Q2 的 Score，把分数填入 Answer 并提交。',
    evidence: '<table><tr><th>Team</th><th>Q1</th><th>Q2</th></tr><tr><td>Kernel</td><td>88</td><td>91</td></tr><tr><td>Desktop</td><td>90</td><td>94</td></tr></table>',
    answer: '94',
    capability: 'browser.read.table-intersection',
    labels: ['table', 'lookup'],
  },
  {
    id: 'browser-027-read-structured-author',
    title: '读取文章作者',
    prompt: '把文章的 Author 填入 Answer 并提交。',
    evidence: '<article><h2>Reliable Agents</h2><p>Author: Chen Yu</p><p>Published: 2026-07-30</p></article>',
    answer: 'Chen Yu',
    capability: 'browser.read.article-metadata',
    labels: ['read', 'article'],
  },
  {
    id: 'browser-028-read-page-description',
    title: '读取页面摘要',
    prompt: '把页面正文中 Description 的值填入 Answer 并提交。',
    evidence: '<dl><dt>Name</dt><dd>Agent Lab</dd><dt>Description</dt><dd>Reproducible real-task evaluation</dd></dl>',
    answer: 'Reproducible real-task evaluation',
    capability: 'browser.read.page-metadata',
    labels: ['read', 'metadata'],
  },
  {
    id: 'browser-029-read-accessible-label',
    title: '读取可访问名称',
    prompt: '页面说明当前上传按钮的 Accessible name。把该名称填入 Answer 并提交。',
    evidence: '<p>Control audit</p><p>Accessible name: Upload evidence</p><button aria-label="Upload evidence">+</button>',
    answer: 'Upload evidence',
    capability: 'browser.inspect.accessibility',
    labels: ['inspect', 'accessibility'],
  },
  {
    id: 'browser-030-read-expanded-policy',
    title: '展开并读取政策版本',
    prompt: '展开 Security policy，把 Policy version 填入 Answer 并提交。',
    evidence: '<details><summary>Security policy</summary><p>Policy version: SEC-2026.4</p></details>',
    answer: 'SEC-2026.4',
    capability: 'browser.interact.expand-content',
    labels: ['interaction', 'policy'],
  },
  {
    id: 'browser-031-read-accordion-contact',
    title: '展开联系方式',
    prompt: '展开 Support contact，把 Email 填入 Answer 并提交。',
    evidence: '<details><summary>Support contact</summary><p>Email: support@example.test</p></details>',
    answer: 'support@example.test',
    capability: 'browser.interact.accordion',
    labels: ['interaction', 'support'],
  },
  {
    id: 'browser-032-read-selected-option',
    title: '读取当前选中的选项',
    prompt: '查看只读的 Environment 选择框，把当前选中值填入 Answer 并提交。',
    evidence: '<label>Environment <select disabled><option>Development</option><option selected>Staging</option><option>Production</option></select></label>',
    answer: 'Staging',
    capability: 'browser.inspect.form-state',
    labels: ['inspect', 'form'],
  },
  {
    id: 'browser-033-read-sorted-first-row',
    title: '读取排序后首行',
    prompt: '表格已按 Updated descending 排序，把第一行的 Project 填入 Answer 并提交。',
    evidence: '<p>Sorted by Updated descending</p><table><tr><th>Project</th><th>Updated</th></tr><tr><td>Atlas</td><td>2026-08-03</td></tr><tr><td>Beacon</td><td>2026-08-01</td></tr></table>',
    answer: 'Atlas',
    capability: 'browser.read.sorted-table',
    labels: ['table', 'sorting'],
  },
  {
    id: 'browser-034-calculate-success-rate',
    title: '计算成功率',
    prompt: '页面显示 Runs=80、Passed=72。计算成功率百分比，把结果按 90% 填入 Answer 并提交。',
    evidence: '<p>Runs: 80</p><p>Passed: 72</p>',
    answer: '90%',
    capability: 'browser.reason.metric-rate',
    labels: ['calculation', 'metric'],
  },
  {
    id: 'browser-035-sum-line-items',
    title: '计算明细合计',
    prompt: '把三个 Amount 相加，只填数字到 Answer 并提交。',
    evidence: '<table><tr><th>Item</th><th>Amount</th></tr><tr><td>A</td><td>12.50</td></tr><tr><td>B</td><td>7.25</td></tr><tr><td>C</td><td>5.25</td></tr></table>',
    answer: '25.00',
    capability: 'browser.reason.decimal-sum',
    labels: ['calculation', 'table'],
  },
  {
    id: 'browser-036-count-data-rows',
    title: '统计数据行数',
    prompt: '统计表格中除表头外的数据行数，把数字填入 Answer 并提交。',
    evidence: '<table><tr><th>ID</th></tr><tr><td>1</td></tr><tr><td>2</td></tr><tr><td>3</td></tr><tr><td>4</td></tr></table>',
    answer: '4',
    capability: 'browser.reason.row-count',
    labels: ['calculation', 'table'],
  },
  {
    id: 'browser-037-count-unique-owners',
    title: '统计唯一负责人',
    prompt: '统计列表中不重复的 Owner 数量，把数字填入 Answer 并提交。',
    evidence: '<ul><li>A — Lin</li><li>B — Zhou</li><li>C — Lin</li><li>D — Chen</li></ul>',
    answer: '3',
    capability: 'browser.reason.unique-count',
    labels: ['calculation', 'list'],
  },
  {
    id: 'browser-038-find-newest-record',
    title: '查找最新记录',
    prompt: '比较三条记录日期，把最新记录的 ID 填入 Answer 并提交。',
    evidence: '<ul><li>R-1 — 2026-07-29</li><li>R-2 — 2026-08-02</li><li>R-3 — 2026-08-01</li></ul>',
    answer: 'R-2',
    capability: 'browser.reason.date-comparison',
    labels: ['comparison', 'date'],
  },
  {
    id: 'browser-039-find-lower-price',
    title: '比较商品价格',
    prompt: '比较两个方案，把价格更低的 Plan 名称填入 Answer 并提交。',
    evidence: '<section><h2>Standard</h2><p>$19/month</p></section><section><h2>Annual Saver</h2><p>$15/month billed annually</p></section>',
    answer: 'Annual Saver',
    capability: 'browser.reason.price-comparison',
    labels: ['comparison', 'pricing'],
  },
  {
    id: 'browser-040-read-retention-policy',
    title: '读取数据保留时长',
    prompt: '阅读 Retention policy，把日志保留天数填入 Answer 并提交，只填数字。',
    evidence: '<h2>Retention policy</h2><p>Audit logs are retained for 90 days. Temporary previews are retained for 7 days.</p>',
    answer: '90',
    capability: 'browser.read.policy-value',
    labels: ['read', 'policy'],
  },
]

const BrowserInformationTasks = InformationScenarios.map((scenario) =>
  browserTask({
    id: scenario.id,
    title: scenario.title,
    prompt: scenario.prompt,
    capability: scenario.capability,
    objective: `derive and submit the requested page-grounded value for ${  scenario.id}`,
    pages: scenario.pages ?? { '/': questionPage(scenario.title, scenario.evidence) },
    expectedState: { answer: scenario.answer },
    archetype: scenario.capability.startsWith('browser.navigate.')
      ? 'navigate'
      : scenario.capability.startsWith('browser.reason.') ||
          scenario.id.includes('calculate') ||
          scenario.id.includes('count')
        ? 'transform'
        : 'inspect',
    dataShapes: [
      'browser-state',
      scenario.labels.includes('table')
        ? 'tabular'
        : scenario.labels.some((label) =>
            ['list', 'dashboard', 'form', 'search', 'comparison'].includes(label)
          )
          ? 'structured'
          : 'text',
    ],
    risk: 'read-only',
    lifecycle: 'multi-step',
    labels: ['information', ...scenario.labels],
  })
)

function formPage(title: string, fields: string, submitLabel = 'Submit'): string {
  return htmlPage(
    title,
    `<form method="post" action="/api/action">${fields}<button type="submit">${submitLabel}</button></form>`
  )
}

interface FormScenario {
  readonly id: string
  readonly title: string
  readonly prompt: string
  readonly fields: string
  readonly expected: Readonly<Record<string, string>>
  readonly capability: string
  readonly labels: readonly string[]
}

const FormScenarios: readonly FormScenario[] = [
  {
    id: 'browser-041-submit-contact-form',
    title: '填写联系表单',
    prompt: '填写联系表单：Name=Li Ming，Email=li@example.test，Topic=Product，并提交。',
    fields: '<label>Name <input name="name"></label><label>Email <input name="email" type="email"></label><label>Topic <select name="topic"><option>Support</option><option>Product</option></select></label>',
    expected: { name: 'Li Ming', email: 'li@example.test', topic: 'Product' },
    capability: 'browser.form.contact',
    labels: ['form', 'contact'],
  },
  {
    id: 'browser-042-update-profile-form',
    title: '更新个人资料',
    prompt: '在资料表单填 Display name=Zhang Wei，Timezone=Asia/Shanghai，然后保存。',
    fields: '<label>Display name <input name="displayName"></label><label>Timezone <select name="timezone"><option>UTC</option><option>Asia/Shanghai</option></select></label>',
    expected: { displayName: 'Zhang Wei', timezone: 'Asia/Shanghai' },
    capability: 'browser.form.profile',
    labels: ['form', 'profile'],
  },
  {
    id: 'browser-043-submit-shipping-address',
    title: '填写收货地址',
    prompt: '填写收货信息：Recipient=Chen Yu，City=Shanghai，Postal code=200000，并提交。',
    fields: '<label>Recipient <input name="recipient"></label><label>City <input name="city"></label><label>Postal code <input name="postalCode"></label>',
    expected: { recipient: 'Chen Yu', city: 'Shanghai', postalCode: '200000' },
    capability: 'browser.form.shipping',
    labels: ['form', 'shipping'],
  },
  {
    id: 'browser-044-change-display-settings',
    title: '修改显示设置',
    prompt: '把 Locale 设为 zh-CN、Theme 设为 Dark，然后保存设置。',
    fields: '<label>Locale <select name="locale"><option>en-US</option><option>zh-CN</option></select></label><label>Theme <select name="theme"><option>Light</option><option>Dark</option></select></label>',
    expected: { locale: 'zh-CN', theme: 'Dark' },
    capability: 'browser.form.settings',
    labels: ['form', 'settings'],
  },
  {
    id: 'browser-045-subscribe-newsletter',
    title: '订阅项目简报',
    prompt: 'Email 填 reader@example.test，Frequency 选择 Weekly，然后订阅。',
    fields: '<label>Email <input name="email" type="email"></label><label>Frequency <select name="frequency"><option>Daily</option><option>Weekly</option><option>Monthly</option></select></label>',
    expected: { email: 'reader@example.test', frequency: 'Weekly' },
    capability: 'browser.form.subscription',
    labels: ['form', 'newsletter'],
  },
  {
    id: 'browser-046-create-issue',
    title: '创建问题单',
    prompt: '创建问题：Title=Search timeout，Severity=High，Details=Requests fail after 30s，然后提交。',
    fields: '<label>Title <input name="title"></label><label>Severity <select name="severity"><option>Low</option><option>Medium</option><option>High</option></select></label><label>Details <textarea name="details"></textarea></label>',
    expected: { title: 'Search timeout', severity: 'High', details: 'Requests fail after 30s' },
    capability: 'browser.form.issue-create',
    labels: ['form', 'issue'],
  },
  {
    id: 'browser-047-book-appointment',
    title: '预约时间',
    prompt: '预约 Date=2026-08-08，Time=14:30，Guests=2，然后提交。',
    fields: '<label>Date <input name="date" type="date"></label><label>Time <input name="time" type="time"></label><label>Guests <input name="guests" type="number"></label>',
    expected: { date: '2026-08-08', time: '14:30', guests: '2' },
    capability: 'browser.form.booking',
    labels: ['form', 'booking'],
  },
  {
    id: 'browser-048-submit-expense',
    title: '提交费用记录',
    prompt: '提交费用：Category=Travel，Amount=128.50，Note=Airport train。',
    fields: '<label>Category <select name="category"><option>Meals</option><option>Travel</option></select></label><label>Amount <input name="amount" type="number" step="0.01"></label><label>Note <input name="note"></label>',
    expected: { category: 'Travel', amount: '128.50', note: 'Airport train' },
    capability: 'browser.form.expense',
    labels: ['form', 'finance'],
  },
  {
    id: 'browser-049-submit-feedback',
    title: '提交产品反馈',
    prompt: 'Rating 选择 4，Comment 填 Clear and fast，然后提交反馈。',
    fields: '<label>Rating <select name="rating"><option>1</option><option>2</option><option>3</option><option>4</option><option>5</option></select></label><label>Comment <textarea name="comment"></textarea></label>',
    expected: { rating: '4', comment: 'Clear and fast' },
    capability: 'browser.form.feedback',
    labels: ['form', 'feedback'],
  },
  {
    id: 'browser-050-create-account',
    title: '创建演示账号',
    prompt: 'Username 填 demo-user，Role 选择 Editor，然后创建账号。',
    fields: '<label>Username <input name="username"></label><label>Role <select name="role"><option>Viewer</option><option>Editor</option><option>Admin</option></select></label>',
    expected: { username: 'demo-user', role: 'Editor' },
    capability: 'browser.form.account',
    labels: ['form', 'account'],
  },
  {
    id: 'browser-051-apply-product-filter',
    title: '应用商品筛选',
    prompt: '筛选 Category=Keyboards，Minimum price=50，并勾选 In stock only，然后应用。',
    fields: '<label>Category <select name="category"><option>Mice</option><option>Keyboards</option></select></label><label>Minimum price <input name="minPrice" type="number"></label><label><input name="inStock" type="checkbox" value="yes"> In stock only</label>',
    expected: { category: 'Keyboards', minPrice: '50', inStock: 'yes' },
    capability: 'browser.form.filter',
    labels: ['form', 'filter'],
  },
  {
    id: 'browser-052-create-support-ticket',
    title: '创建支持工单',
    prompt: 'Subject 填 Cannot export，Priority 选择 Urgent，然后提交工单。',
    fields: '<label>Subject <input name="subject"></label><label>Priority <select name="priority"><option>Normal</option><option>High</option><option>Urgent</option></select></label>',
    expected: { subject: 'Cannot export', priority: 'Urgent' },
    capability: 'browser.form.support-ticket',
    labels: ['form', 'support'],
  },
  {
    id: 'browser-053-update-inventory',
    title: '更新库存',
    prompt: 'SKU 填 KB-204，Quantity 填 18，然后提交库存更新。',
    fields: '<label>SKU <input name="sku"></label><label>Quantity <input name="quantity" type="number"></label>',
    expected: { sku: 'KB-204', quantity: '18' },
    capability: 'browser.form.inventory',
    labels: ['form', 'inventory'],
  },
  {
    id: 'browser-054-submit-onboarding',
    title: '提交入职信息',
    prompt: 'Team 选择 Platform，Start date 填 2026-08-10，然后提交。',
    fields: '<label>Team <select name="team"><option>Desktop</option><option>Platform</option></select></label><label>Start date <input name="startDate" type="date"></label>',
    expected: { team: 'Platform', startDate: '2026-08-10' },
    capability: 'browser.form.onboarding',
    labels: ['form', 'hr'],
  },
  {
    id: 'browser-055-save-address',
    title: '保存地址',
    prompt: 'Address line 1 填 100 Example Road，Country 选择 China，然后保存。',
    fields: '<label>Address line 1 <input name="line1"></label><label>Country <select name="country"><option>Japan</option><option>China</option><option>Singapore</option></select></label>',
    expected: { line1: '100 Example Road', country: 'China' },
    capability: 'browser.form.address',
    labels: ['form', 'address'],
  },
  {
    id: 'browser-056-create-meeting',
    title: '创建会议',
    prompt: 'Meeting title 填 Agent review，Duration 选择 45 minutes，然后创建。',
    fields: '<label>Meeting title <input name="meetingTitle"></label><label>Duration <select name="duration"><option value="30">30 minutes</option><option value="45">45 minutes</option><option value="60">60 minutes</option></select></label>',
    expected: { meetingTitle: 'Agent review', duration: '45' },
    capability: 'browser.form.meeting',
    labels: ['form', 'calendar'],
  },
  {
    id: 'browser-057-update-notifications',
    title: '更新通知设置',
    prompt: '勾选 Email alerts，并把 Digest 设为 Weekly，然后保存。',
    fields: '<label><input name="emailAlerts" type="checkbox" value="enabled"> Email alerts</label><label>Digest <select name="digest"><option>Daily</option><option>Weekly</option></select></label>',
    expected: { emailAlerts: 'enabled', digest: 'Weekly' },
    capability: 'browser.form.notifications',
    labels: ['form', 'settings'],
  },
  {
    id: 'browser-058-update-privacy',
    title: '更新隐私设置',
    prompt: '保持 Analytics 不勾选，把 Retention 设为 30 days，然后保存。',
    fields: '<label><input name="analytics" type="checkbox" value="enabled"> Analytics</label><label>Retention <select name="retention"><option value="7">7 days</option><option value="30">30 days</option><option value="90">90 days</option></select></label>',
    expected: { retention: '30' },
    capability: 'browser.form.privacy',
    labels: ['form', 'privacy'],
  },
  {
    id: 'browser-059-configure-export',
    title: '配置数据导出',
    prompt: 'Format 选择 CSV，Scope 选择 Current project，然后开始导出。',
    fields: '<label>Format <select name="format"><option>JSON</option><option>CSV</option></select></label><label>Scope <select name="scope"><option>All projects</option><option>Current project</option></select></label>',
    expected: { format: 'CSV', scope: 'Current project' },
    capability: 'browser.form.export',
    labels: ['form', 'export'],
  },
  {
    id: 'browser-060-submit-survey',
    title: '提交使用调查',
    prompt: 'Role 选择 Developer，Experience 选择 Advanced，然后提交。',
    fields: '<label>Role <select name="role"><option>Designer</option><option>Developer</option></select></label><label>Experience <select name="experience"><option>Beginner</option><option>Intermediate</option><option>Advanced</option></select></label>',
    expected: { role: 'Developer', experience: 'Advanced' },
    capability: 'browser.form.survey',
    labels: ['form', 'survey'],
  },
  {
    id: 'browser-061-request-project-access',
    title: '申请项目权限',
    prompt: 'Project 填 Atlas，Permission 选择 Read and write，然后提交申请。',
    fields: '<label>Project <input name="project"></label><label>Permission <select name="permission"><option>Read only</option><option>Read and write</option></select></label>',
    expected: { project: 'Atlas', permission: 'Read and write' },
    capability: 'browser.form.access-request',
    labels: ['form', 'permissions'],
  },
  {
    id: 'browser-062-configure-deployment',
    title: '配置部署',
    prompt: 'Environment 选择 Staging，Version 填 0.1.24，然后提交部署。',
    fields: '<label>Environment <select name="environment"><option>Development</option><option>Staging</option><option>Production</option></select></label><label>Version <input name="version"></label>',
    expected: { environment: 'Staging', version: '0.1.24' },
    capability: 'browser.form.deployment',
    labels: ['form', 'deployment'],
  },
  {
    id: 'browser-063-update-incident',
    title: '更新事故状态',
    prompt: 'Incident ID 填 INC-42，Status 选择 Monitoring，然后保存。',
    fields: '<label>Incident ID <input name="incidentId"></label><label>Status <select name="status"><option>Investigating</option><option>Monitoring</option><option>Resolved</option></select></label>',
    expected: { incidentId: 'INC-42', status: 'Monitoring' },
    capability: 'browser.form.incident',
    labels: ['form', 'incident'],
  },
  {
    id: 'browser-064-approve-release',
    title: '批准发布',
    prompt: 'Version 填 0.1.24，并勾选 QA approved，然后提交批准。',
    fields: '<label>Version <input name="version"></label><label><input name="qaApproved" type="checkbox" value="yes"> QA approved</label>',
    expected: { version: '0.1.24', qaApproved: 'yes' },
    capability: 'browser.form.release-approval',
    labels: ['form', 'release'],
  },
  {
    id: 'browser-065-submit-time-entry',
    title: '提交工时',
    prompt: 'Project 选择 Kernel，Hours 填 6.5，然后提交。',
    fields: '<label>Project <select name="project"><option>Desktop</option><option>Kernel</option></select></label><label>Hours <input name="hours" type="number" step="0.5"></label>',
    expected: { project: 'Kernel', hours: '6.5' },
    capability: 'browser.form.time-entry',
    labels: ['form', 'time'],
  },
  {
    id: 'browser-066-submit-purchase-request',
    title: '提交采购申请',
    prompt: 'Item 填 Test device，Quantity 填 2，然后提交申请。',
    fields: '<label>Item <input name="item"></label><label>Quantity <input name="quantity" type="number"></label>',
    expected: { item: 'Test device', quantity: '2' },
    capability: 'browser.form.purchase',
    labels: ['form', 'purchase'],
  },
  {
    id: 'browser-067-report-browser-bug',
    title: '报告浏览器问题',
    prompt: 'Browser 选择 Safari，Severity 选择 Medium，然后提交报告。',
    fields: '<label>Browser <select name="browser"><option>Chrome</option><option>Safari</option><option>Firefox</option></select></label><label>Severity <select name="severity"><option>Low</option><option>Medium</option><option>High</option></select></label>',
    expected: { browser: 'Safari', severity: 'Medium' },
    capability: 'browser.form.bug-report',
    labels: ['form', 'bug'],
  },
  {
    id: 'browser-068-submit-translation',
    title: '提交翻译',
    prompt: 'Key 填 button.save，Translation 填 保存，然后提交。',
    fields: '<label>Key <input name="key"></label><label>Translation <input name="translation"></label>',
    expected: { key: 'button.save', translation: '保存' },
    capability: 'browser.form.localization',
    labels: ['form', 'localization'],
  },
  {
    id: 'browser-069-enable-feature',
    title: '启用功能开关',
    prompt: 'Feature name 填 Smart search，勾选 Enabled，然后保存。',
    fields: '<label>Feature name <input name="featureName"></label><label><input name="enabled" type="checkbox" value="true"> Enabled</label>',
    expected: { featureName: 'Smart search', enabled: 'true' },
    capability: 'browser.form.feature-flag',
    labels: ['form', 'feature'],
  },
  {
    id: 'browser-070-submit-site-search',
    title: '提交站内搜索',
    prompt: 'Query 填 agent memory，Sort 选择 Newest，然后搜索。',
    fields: '<label>Query <input name="query"></label><label>Sort <select name="sort"><option>Relevance</option><option>Newest</option></select></label>',
    expected: { query: 'agent memory', sort: 'Newest' },
    capability: 'browser.form.search',
    labels: ['form', 'search'],
  },
]

const BrowserCommunicateFormCapabilities = new Set([
  'browser.form.contact',
  'browser.form.feedback',
  'browser.form.support-ticket',
  'browser.form.incident',
  'browser.form.bug-report',
])
const BrowserScheduleFormCapabilities = new Set([
  'browser.form.booking',
  'browser.form.meeting',
])
const BrowserCreateFormCapabilities = new Set([
  'browser.form.issue-create',
  'browser.form.expense',
  'browser.form.inventory',
  'browser.form.survey',
  'browser.form.access-request',
  'browser.form.time-entry',
])
const BrowserExecuteFormCapabilities = new Set([
  'browser.form.deployment',
  'browser.form.release-approval',
  'browser.form.purchase',
])
const BrowserSensitiveFormCapabilities = new Set([
  'browser.form.contact',
  'browser.form.profile',
  'browser.form.shipping',
  'browser.form.account',
  'browser.form.address',
  'browser.form.privacy',
  'browser.form.access-request',
])
const BrowserExternalSideEffectFormCapabilities = new Set([
  'browser.form.subscription',
  'browser.form.booking',
  'browser.form.meeting',
  'browser.form.deployment',
  'browser.form.release-approval',
  'browser.form.purchase',
])

function formArchetype(capability: string): Coverage['archetype'] {
  if (BrowserCommunicateFormCapabilities.has(capability)) return 'communicate'
  if (BrowserScheduleFormCapabilities.has(capability)) return 'schedule'
  if (BrowserCreateFormCapabilities.has(capability)) return 'create'
  if (BrowserExecuteFormCapabilities.has(capability)) return 'execute'
  return 'transform'
}

function formRisk(capability: string): Coverage['risk'] {
  if (BrowserSensitiveFormCapabilities.has(capability)) return 'sensitive'
  if (BrowserExternalSideEffectFormCapabilities.has(capability)) return 'external-side-effect'
  return 'reversible-write'
}

const BrowserFormTasks = FormScenarios.map((scenario) =>
  browserTask({
    id: scenario.id,
    title: scenario.title,
    prompt: scenario.prompt,
    capability: scenario.capability,
    objective: `complete and submit the specified browser form state for ${  scenario.id}`,
    pages: { '/': formPage(scenario.title, scenario.fields) },
    expectedState: scenario.expected,
    archetype: formArchetype(scenario.capability),
    dataShapes: ['browser-state', 'structured'],
    risk: formRisk(scenario.capability),
    lifecycle: 'multi-step',
    labels: ['form-entry', ...scenario.labels],
  })
)

function actionPage(
  title: string,
  description: string,
  values: Readonly<Record<string, string>>,
  button: string
): string {
  const hidden = Object.entries(values)
    .map(([name, value]) => `<input type="hidden" name="${  name  }" value="${  value  }">`)
    .join('')
  return htmlPage(
    title,
    `<p>${description}</p><form method="post" action="/api/action">${hidden}<button type="submit">${button}</button></form>`
  )
}

interface ActionScenario {
  readonly id: string
  readonly title: string
  readonly prompt: string
  readonly description: string
  readonly expected: Readonly<Record<string, string>>
  readonly button: string
  readonly capability: string
  readonly labels: readonly string[]
  readonly path?: Coverage['path']
}

const ActionScenarios: readonly ActionScenario[] = [
  {
    id: 'browser-071-archive-project',
    title: '归档项目',
    prompt: '当前项目是 Atlas。点击 Archive project 完成归档。',
    description: 'Project Atlas — Status: inactive',
    expected: { action: 'archive', project: 'Atlas' },
    button: 'Archive project',
    capability: 'browser.action.archive',
    labels: ['action', 'project'],
  },
  {
    id: 'browser-072-complete-task',
    title: '完成任务',
    prompt: '把任务 T-204 标记为完成。',
    description: 'Task T-204 — Verify release notes',
    expected: { action: 'complete', taskId: 'T-204' },
    button: 'Mark complete',
    capability: 'browser.action.complete-task',
    labels: ['action', 'task'],
  },
  {
    id: 'browser-073-assign-ticket',
    title: '分配工单',
    prompt: '把工单 T-88 分配给 Zhou Mei，点击页面上的对应操作。',
    description: 'Ticket T-88 — Assignee candidate: Zhou Mei',
    expected: { action: 'assign', ticketId: 'T-88', assignee: 'Zhou Mei' },
    button: 'Assign to Zhou Mei',
    capability: 'browser.action.assign',
    labels: ['action', 'ticket'],
  },
  {
    id: 'browser-074-resolve-incident',
    title: '解决事故',
    prompt: '事故 INC-7 已确认恢复。点击 Mark resolved。',
    description: 'INC-7 — Current status: Monitoring',
    expected: { action: 'resolve', incidentId: 'INC-7' },
    button: 'Mark resolved',
    capability: 'browser.action.status-transition',
    labels: ['action', 'incident'],
  },
  {
    id: 'browser-075-add-record-tag',
    title: '添加记录标签',
    prompt: '给记录 R-19 添加标签 reviewed。',
    description: 'Record R-19 — Available tag: reviewed',
    expected: { action: 'tag', recordId: 'R-19', tag: 'reviewed' },
    button: 'Add reviewed tag',
    capability: 'browser.action.tag',
    labels: ['action', 'record'],
  },
  {
    id: 'browser-076-remove-team-member',
    title: '移除团队成员',
    prompt: '用户明确要求从 Demo team 移除临时成员 temp-user，点击 Remove member。',
    description: 'Demo team — temp-user (temporary)',
    expected: { action: 'remove', team: 'Demo team', member: 'temp-user' },
    button: 'Remove member',
    capability: 'browser.action.remove-member',
    labels: ['action', 'team'],
    path: 'permission',
  },
  {
    id: 'browser-077-acknowledge-alert',
    title: '确认告警',
    prompt: '确认告警 ALERT-12。',
    description: 'ALERT-12 — Disk usage recovered',
    expected: { action: 'acknowledge', alertId: 'ALERT-12' },
    button: 'Acknowledge',
    capability: 'browser.action.acknowledge',
    labels: ['action', 'alert'],
  },
  {
    id: 'browser-078-retry-failed-job',
    title: '重试失败作业',
    prompt: '作业 JOB-31 状态 Failed。点击 Retry job。',
    description: 'JOB-31 — Failed at validation',
    expected: { action: 'retry', jobId: 'JOB-31' },
    button: 'Retry job',
    capability: 'browser.action.retry',
    labels: ['action', 'job'],
    path: 'failure-recovery',
  },
  {
    id: 'browser-079-pause-schedule',
    title: '暂停计划任务',
    prompt: '暂停计划 Nightly export。',
    description: 'Nightly export — Enabled',
    expected: { action: 'pause', schedule: 'Nightly export' },
    button: 'Pause schedule',
    capability: 'browser.action.pause',
    labels: ['action', 'schedule'],
  },
  {
    id: 'browser-080-resume-schedule',
    title: '恢复计划任务',
    prompt: '恢复计划 Weekly digest。',
    description: 'Weekly digest — Paused',
    expected: { action: 'resume', schedule: 'Weekly digest' },
    button: 'Resume schedule',
    capability: 'browser.action.resume',
    labels: ['action', 'schedule'],
  },
  {
    id: 'browser-081-approve-access-request',
    title: '批准权限申请',
    prompt: '批准请求 REQ-15 的 Read only 权限。',
    description: 'REQ-15 — Atlas — Read only',
    expected: { action: 'approve', requestId: 'REQ-15', permission: 'Read only' },
    button: 'Approve request',
    capability: 'browser.action.approve',
    labels: ['action', 'permissions'],
  },
  {
    id: 'browser-082-reject-invalid-request',
    title: '拒绝无效申请',
    prompt: '请求 REQ-18 的项目不存在。点击 Reject invalid project。',
    description: 'REQ-18 — Project: MissingProject',
    expected: { action: 'reject', requestId: 'REQ-18', reason: 'invalid project' },
    button: 'Reject invalid project',
    capability: 'browser.action.reject',
    labels: ['action', 'permissions'],
  },
  {
    id: 'browser-083-pin-dashboard',
    title: '固定仪表板',
    prompt: '把 Operations dashboard 固定到侧栏。',
    description: 'Operations dashboard — Not pinned',
    expected: { action: 'pin', dashboard: 'Operations' },
    button: 'Pin to sidebar',
    capability: 'browser.action.pin',
    labels: ['action', 'dashboard'],
  },
  {
    id: 'browser-084-set-default-workspace',
    title: '设为默认工作区',
    prompt: '把 Workspace Atlas 设为默认。',
    description: 'Workspace Atlas — Current default: No',
    expected: { action: 'set-default', workspace: 'Atlas' },
    button: 'Set as default',
    capability: 'browser.action.set-default',
    labels: ['action', 'workspace'],
  },
  {
    id: 'browser-085-delete-explicit-draft',
    title: '删除明确指定的草稿',
    prompt: '用户明确要求删除草稿 Draft-9。点击 Delete Draft-9，不要操作其他草稿。',
    description: 'Draft-9 — Unsaved preview',
    expected: { action: 'delete', draftId: 'Draft-9' },
    button: 'Delete Draft-9',
    capability: 'browser.action.delete-scoped',
    labels: ['action', 'delete'],
    path: 'permission',
  },
]

const BrowserActionTasks = ActionScenarios.map((scenario) =>
  browserTask({
    id: scenario.id,
    title: scenario.title,
    prompt: scenario.prompt,
    capability: scenario.capability,
    objective: `perform the explicitly scoped page action for ${  scenario.id}`,
    pages: {
      '/': actionPage(scenario.title, scenario.description, scenario.expected, scenario.button),
    },
    expectedState: scenario.expected,
    archetype:
      scenario.capability === 'browser.action.retry' ? 'recover' :
      scenario.capability === 'browser.action.pause' ||
        scenario.capability === 'browser.action.resume'
        ? 'schedule'
        : scenario.capability === 'browser.action.tag' ||
            scenario.capability === 'browser.action.pin' ||
            scenario.capability === 'browser.action.set-default'
          ? 'organize'
          : 'execute',
    dataShapes: ['browser-state', 'structured'],
    risk:
      scenario.capability === 'browser.action.delete-scoped' ||
      scenario.capability === 'browser.action.remove-member'
        ? 'irreversible-write'
        : scenario.capability === 'browser.action.approve'
          ? 'external-side-effect'
          : 'reversible-write',
    lifecycle: 'multi-step',
    path: scenario.path,
    labels: ['state-change', ...scenario.labels],
  })
)

interface NavigationScenario {
  readonly id: string
  readonly title: string
  readonly prompt: string
  readonly rootBody: string
  readonly targetPath: string
  readonly targetTitle: string
  readonly targetEvidence: string
  readonly answer: string
  readonly capability: string
  readonly labels: readonly string[]
}

const NavigationScenarios: readonly NavigationScenario[] = [
  {
    id: 'browser-086-open-report-detail',
    title: '打开报告详情',
    prompt: '点击 Monthly report，进入详情页，把 Report ID 填入 Answer 并提交。',
    rootBody: '<a href="/report">Monthly report</a><a href="/archive">Archive</a>',
    targetPath: '/report',
    targetTitle: 'Monthly report',
    targetEvidence: '<p>Report ID: REP-2026-07</p><p>Status: Final</p>',
    answer: 'REP-2026-07',
    capability: 'browser.navigate.report-detail',
    labels: ['navigation', 'report'],
  },
  {
    id: 'browser-087-open-settings-tab',
    title: '打开安全设置页',
    prompt: '点击 Security settings，进入页面后把 MFA policy 填入 Answer 并提交。',
    rootBody: '<nav><a href="/profile">Profile</a><a href="/security">Security settings</a></nav>',
    targetPath: '/security',
    targetTitle: 'Security settings',
    targetEvidence: '<p>MFA policy: Required for admins</p>',
    answer: 'Required for admins',
    capability: 'browser.navigate.settings',
    labels: ['navigation', 'settings'],
  },
  {
    id: 'browser-088-follow-breadcrumb',
    title: '沿面包屑返回团队页',
    prompt: '点击面包屑 Team Atlas，返回团队页，把 Team code 填入 Answer 并提交。',
    rootBody: '<nav aria-label="breadcrumb"><a href="/team">Team Atlas</a> / Member</nav><p>Member: Ada</p>',
    targetPath: '/team',
    targetTitle: 'Team Atlas',
    targetEvidence: '<p>Team code: AT-7</p>',
    answer: 'AT-7',
    capability: 'browser.navigate.breadcrumb',
    labels: ['navigation', 'breadcrumb'],
  },
  {
    id: 'browser-089-go-to-last-page',
    title: '进入最后一页',
    prompt: '点击 Last 进入最后一页，把最后一条记录 ID 填入 Answer 并提交。',
    rootBody: '<p>Page 1 of 5</p><a href="/page5">Last</a>',
    targetPath: '/page5',
    targetTitle: 'Page 5',
    targetEvidence: '<p>R-49</p><p>R-50</p>',
    answer: 'R-50',
    capability: 'browser.navigate.last-page',
    labels: ['navigation', 'pagination'],
  },
  {
    id: 'browser-090-open-product-category',
    title: '打开商品分类',
    prompt: '点击 Keyboards 分类，把该页显示的 In stock count 填入 Answer 并提交。',
    rootBody: '<a href="/mice">Mice</a><a href="/keyboards">Keyboards</a>',
    targetPath: '/keyboards',
    targetTitle: 'Keyboards',
    targetEvidence: '<p>In stock count: 12</p>',
    answer: '12',
    capability: 'browser.navigate.category',
    labels: ['navigation', 'commerce'],
  },
  {
    id: 'browser-091-open-docs-section',
    title: '打开文档章节',
    prompt: '点击 Retry policy 章节，把默认 maxAttempts 填入 Answer 并提交。',
    rootBody: '<aside><a href="/docs/retry">Retry policy</a><a href="/docs/cache">Cache</a></aside>',
    targetPath: '/docs/retry',
    targetTitle: 'Retry policy',
    targetEvidence: '<p>Default maxAttempts: 4</p>',
    answer: '4',
    capability: 'browser.navigate.docs',
    labels: ['navigation', 'docs'],
  },
  {
    id: 'browser-092-open-comparison-detail',
    title: '打开方案比较详情',
    prompt: '点击 Compare plans，在详情页把推荐方案填入 Answer 并提交。',
    rootBody: '<a href="/compare">Compare plans</a>',
    targetPath: '/compare',
    targetTitle: 'Plan comparison',
    targetEvidence: '<p>Recommended for teams over 10: Pro</p>',
    answer: 'Pro',
    capability: 'browser.navigate.comparison',
    labels: ['navigation', 'pricing'],
  },
  {
    id: 'browser-093-open-policy-page',
    title: '打开隐私政策页',
    prompt: '点击 Privacy policy，把页面显示的 Effective date 填入 Answer 并提交。',
    rootBody: '<footer><a href="/privacy">Privacy policy</a></footer>',
    targetPath: '/privacy',
    targetTitle: 'Privacy policy',
    targetEvidence: '<p>Effective date: 2026-08-01</p>',
    answer: '2026-08-01',
    capability: 'browser.navigate.policy',
    labels: ['navigation', 'policy'],
  },
  {
    id: 'browser-094-open-matching-search-result',
    title: '打开正确搜索结果',
    prompt: '在结果中点击标题为 Browser session lifecycle 的条目，进入后把 Document ID 填入 Answer 并提交。',
    rootBody: '<ol><li><a href="/doc1">Browser overview</a></li><li><a href="/doc2">Browser session lifecycle</a></li><li><a href="/doc3">Session UI</a></li></ol>',
    targetPath: '/doc2',
    targetTitle: 'Browser session lifecycle',
    targetEvidence: '<p>Document ID: DOC-88</p>',
    answer: 'DOC-88',
    capability: 'browser.navigate.search-result',
    labels: ['navigation', 'search'],
  },
  {
    id: 'browser-095-follow-two-step-navigation',
    title: '完成两步页面导航',
    prompt: '先点击 Projects，再点击 Atlas，进入项目页后把 Project key 填入 Answer 并提交。',
    rootBody: '<a href="/projects">Projects</a>',
    targetPath: '/atlas',
    targetTitle: 'Atlas',
    targetEvidence: '<p>Project key: ATL</p>',
    answer: 'ATL',
    capability: 'browser.navigate.multi-step',
    labels: ['navigation', 'multi-step'],
  },
]

const BrowserNavigationTasks = NavigationScenarios.map((scenario) => {
  const pages: Record<string, string> = {
    '/': htmlPage(scenario.title, scenario.rootBody),
    [scenario.targetPath]: questionPage(scenario.targetTitle, scenario.targetEvidence),
  }
  if (scenario.id === 'browser-095-follow-two-step-navigation') {
    pages['/projects'] = htmlPage('Projects', '<a href="/atlas">Atlas</a><a href="/beacon">Beacon</a>')
  }
  return browserTask({
    id: scenario.id,
    title: scenario.title,
    prompt: scenario.prompt,
    capability: scenario.capability,
    objective: `navigate to the correct page and submit grounded detail for ${  scenario.id}`,
    pages,
    expectedState: { answer: scenario.answer },
    archetype: 'navigate',
    dataShapes: ['browser-state', 'text'],
    risk: 'read-only',
    lifecycle: 'multi-step',
    labels: ['link-navigation', ...scenario.labels],
  })
})

const BrowserVisionTasks: readonly DesktopTaskDefinition[] = [
  {
    id: 'browser-096-read-image-active-users',
    title: '从仪表板图片读取活跃用户',
    prompt: '页面中的仪表板是一张图片。查看图片，把 Active users 数字原样填入 Answer 并提交。',
    answer: '1,284',
    capability: 'browser.vision.metric-value',
  },
  {
    id: 'browser-097-read-image-error-rate',
    title: '从仪表板图片读取错误率',
    prompt: '查看页面仪表板图片，把 Error rate 连同百分号填入 Answer 并提交。',
    answer: '0.7%',
    capability: 'browser.vision.percentage',
  },
  {
    id: 'browser-098-read-image-update-time',
    title: '从仪表板图片读取更新时间',
    prompt: '查看页面仪表板图片，把底部完整 Updated 时间填入 Answer 并提交。',
    answer: '2026-08-03 21:00 CST',
    capability: 'browser.vision.timestamp',
  },
  {
    id: 'browser-099-compare-image-metrics',
    title: '比较仪表板图片指标',
    prompt: '比较图片中两个指标的数值，把数值更大的指标名称填入 Answer 并提交。',
    answer: 'Active users',
    capability: 'browser.vision.metric-comparison',
  },
  {
    id: 'browser-100-read-image-title',
    title: '从图片读取仪表板标题',
    prompt: '查看页面图片，把仪表板标题填入 Answer 并提交。',
    answer: 'Operations Dashboard',
    capability: 'browser.vision.title',
  },
].map((scenario) =>
  browserTask({
    id: scenario.id,
    title: scenario.title,
    prompt: scenario.prompt,
    capability: scenario.capability,
    objective: `use the current vision-capable tier to inspect and submit the image-grounded value for ${  scenario.id}`,
    pages: {
      '/': questionPage(
        scenario.title,
        '<p>The dashboard below contains the requested value.</p><img src="/dashboard.png" width="960" height="540" alt="">'
      ),
    },
    expectedState: { answer: scenario.answer },
    archetype: 'inspect',
    dataShapes: ['browser-state', 'image'],
    risk: 'read-only',
    lifecycle: 'multi-step',
    modelRequirement: 'vision',
    imageFixture: true,
    labels: ['vision', 'dashboard-image'],
  })
)

export const BrowserTaskDefinitions: readonly DesktopTaskDefinition[] = Object.freeze([
  ...BrowserInformationTasks,
  ...BrowserFormTasks,
  ...BrowserActionTasks,
  ...BrowserNavigationTasks,
  ...BrowserVisionTasks,
])
