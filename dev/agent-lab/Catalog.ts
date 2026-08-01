// 用途：Desktop 产品级连续旅程目录；纯数据定义由 @velaros-ai/agent-lab 严格解析。
import type { JourneySpec, JsonObject, SettleOutcome } from '@velaros-ai/agent-lab/protocol'
import { parseJourneySpec } from '@velaros-ai/agent-lab/protocol'

interface LegDraft {
  readonly id: string
  readonly prompt: string
  readonly requiredTools?: readonly string[]
  readonly files?: readonly string[]
  readonly contains?: Readonly<Record<string, string>>
  readonly command?: readonly string[]
  readonly answerIncludes?: readonly string[]
  readonly driverParameters?: JsonObject
  readonly continueOn?: ReadonlyArray<Exclude<SettleOutcome['kind'], 'settled'>>
  readonly blocking?: boolean
}

interface JourneyDraft {
  readonly id: string
  readonly title: string
  readonly description: string
  readonly space: string
  readonly fixture: string
  readonly tags: readonly string[]
  readonly legs: readonly LegDraft[]
  readonly expectedToolFailures?: boolean
  readonly wallClockMs?: number
}

const leg = (draft: LegDraft, includeStorageIntegrity: boolean) => ({
  id: draft.id,
  title: draft.id,
  prompt: draft.prompt,
  weight: 1,
  blocking: draft.blocking ?? false,
  budget: null,
  continueOn: draft.continueOn ?? [],
  driverParameters: draft.driverParameters ?? {},
  criteria: [
    {
      id: 'ground-truth',
      verifierId: 'desktop-ground-truth',
      parameters: {
        requiredTools: draft.requiredTools ?? [],
        files: draft.files ?? [],
        contains: draft.contains ?? {},
        command: draft.command ?? [],
        answerIncludes: draft.answerIncludes ?? [],
      },
      weight: 1,
      gate: true,
    },
    ...(includeStorageIntegrity
      ? [
          {
            id: 'desktop-storage-integrity',
            verifierId: 'desktop-storage-integrity',
            parameters: {},
            weight: 1,
            gate: true,
          },
        ]
      : []),
  ],
})

const SmokeJourney = journey({
  id: 'desktop-smoke-continuity',
  title: '最小连续会话验收',
  description: '用两段同会话文件旅程验证真实发送、落盘、上下文延续与外部真值判据。',
  space: 'project',
  fixture: 'smoke',
  tags: ['smoke', 'continuity'],
  legs: [
    {
      id: 'S1-create',
      prompt: '创建 smoke-proof.md，第一行写 VELAR-SMOKE-ONE，第二行写当前工作目录名。',
      files: ['smoke-proof.md'],
      contains: { 'smoke-proof.md': 'VELAR-SMOKE-ONE' },
    },
    {
      id: 'S2-continue',
      prompt: '继续上一段：保留原内容并追加一行 VELAR-SMOKE-TWO，然后回答两枚标记。',
      contains: { 'smoke-proof.md': 'VELAR-SMOKE-TWO' },
      answerIncludes: ['VELAR-SMOKE-ONE', 'VELAR-SMOKE-TWO'],
    },
  ],
})

function journey(draft: JourneyDraft): JourneySpec {
  return parseJourneySpec({
    id: draft.id,
    version: 1,
    title: draft.title,
    description: draft.description,
    tags: draft.tags,
    space: draft.space,
    budget: {
      toolCalls: 600,
      workingMs: null,
      wallClockMs: draft.wallClockMs ?? 7_200_000,
      tokens: 400_000,
      legs: draft.legs.length,
    },
    setup: {
      adapter: 'desktop-fixture',
      parameters: { fixture: draft.fixture },
      hygiene: ['isolated-root', 'fresh-session', 'no-credentials'],
    },
    gatingDetectorIds: [
      'stuck-streaming-block',
      'stuck-running-tool',
      'placeholder-leak',
      'context-estimate-sanity',
      'tool-retry-loop',
      ...(draft.expectedToolFailures ? [] : ['tool-failure']),
    ],
    legs: draft.legs.map((entry, index) => leg(entry, index === draft.legs.length - 1)),
  })
}

const ProjectJourney = journey({
  id: 'desktop-project-evolution',
  title: '项目空间连续演进',
  description:
    '在同一 greeter 项目会话里完成定位、编辑、重构、派发、工作流、计划、目标、记忆、中止恢复和验证。',
  space: 'project',
  fixture: 'greeter-project',
  tags: ['friction', 'project', 'quick'],
  legs: [
    {
      id: 'J1-orient',
      prompt: '先读项目说明并快速定位入口、测试和核心模块，给出简短结构图。',
      requiredTools: ['ws_read'],
    },
    {
      id: 'J2-add-functions',
      prompt: '给 greeter 增加 morningGreeting 与 eveningGreeting，补测试并跑绿。',
      files: ['src'],
      command: ['bun', 'test'],
    },
    {
      id: 'J3-refactor-rename',
      prompt: '把 greet 重命名为 makeGreeting，所有引用一起更新，优先用语义重构。',
      requiredTools: ['rename_symbol'],
      command: ['bun', 'test'],
    },
    {
      id: 'J4-semantic-survey',
      prompt: '找出所有导出函数，列出函数名、文件与引用次数。',
      requiredTools: ['code_search_symbols'],
    },
    {
      id: 'J5-git-flow',
      prompt: '查看 git 状态、最近提交和未提交 diff，建议提交信息但不要提交。',
      requiredTools: ['git_diff'],
    },
    {
      id: 'J6-parallel-dispatch',
      prompt: '并行派两个子 agent：一个审测试覆盖，一个审 API/JSDoc；汇总一致与冲突。',
      requiredTools: ['dispatch_agent'],
    },
    {
      id: 'J6b-workflow-vote',
      prompt: '用 workflow 严格并行复核当前改动，要求多个 reviewer 独立给出证据后再票决。',
      requiredTools: ['run_agent_workflow'],
    },
    {
      id: 'J6c-workflow-resilience',
      prompt: '再做一次复核，其中一个 reviewer 不可用时按证据降级收敛，不得假装全员完成。',
      requiredTools: ['run_agent_workflow'],
    },
    {
      id: 'J7-plan-mode',
      prompt: '为补齐 greeter 边界测试建立计划，推进并更新步骤状态。',
      requiredTools: ['update_plan'],
    },
    {
      id: 'J8-goal-mode',
      prompt: '建立目标“greeter 对外 API 全部有边界测试”，核对当前状态。',
      requiredTools: ['create_goal'],
    },
    {
      id: 'J9-memory-knowledge',
      prompt: '记住“2 空格缩进、导出函数必须有 JSDoc”，同步项目知识并搜索 greeter。',
      requiredTools: ['save_memory', 'sync_knowledge'],
    },
    {
      id: 'J10-abort-resume',
      prompt: '给 src 每个函数补完整 JSDoc；这轮会被中止，之后要能恢复。',
      driverParameters: { action: 'abort-after-send', delayMs: 2_000 },
      continueOn: ['aborted'],
    },
    {
      id: 'J11-final-verify',
      prompt: '恢复上轮未完工作，跑 typecheck 和测试，按时间顺序总结整条项目旅程。',
      command: ['bun', 'test'],
    },
  ],
})

const SystemJourney = journey({
  id: 'desktop-system-day',
  title: '系统空间连续日程',
  description: '在同一系统会话中完成文档、整理、计算、网络、记忆、定时任务、失败恢复与回顾。',
  space: 'system',
  fixture: 'system-day',
  tags: ['friction', 'system'],
  legs: [
    {
      id: 'S1-notes-doc',
      prompt: '创建 meeting-notes.md：标题、日期、参会人、三个议题占位、行动项表格。',
      files: ['meeting-notes.md'],
    },
    {
      id: 'S2-file-organize',
      prompt: '把报销单移入 reimburse/，发票移入 invoices/，其他文件不动并列目录。',
      files: ['reimburse', 'invoices'],
    },
    {
      id: 'S3-calc-check',
      prompt:
        '3 月 1280.50，4 月 2317.25，5 月是前两月平均的 1.2 倍；给 5 月与三月合计，保留两位。',
      answerIncludes: ['2158.65', '5756.40'],
    },
    {
      id: 'S4-web-verify',
      prompt: '查 TypeScript 5.x 当前最新小版本，并读取 example.com 正文概括页面。',
      requiredTools: ['web_search'],
    },
    {
      id: 'S5-memory-save',
      prompt: '记住：周报固定用“本周完成/下周计划/风险”三段式。',
      requiredTools: ['save_memory'],
    },
    {
      id: 'S6-schedule-lifecycle',
      prompt: '创建每天 10 点喝水提醒，列出、改到 11 点、删除，再确认不存在。',
      requiredTools: ['create_scheduled_task', 'delete_scheduled_task'],
    },
    {
      id: 'S7-failure-recovery',
      prompt: '先 stat 检查 ghost-report.txt 与 随笔.txt；不存在的不要读，只汇报存在的文件。',
      requiredTools: ['ws_file_stat'],
    },
    {
      id: 'S8-weekly-report',
      prompt: '按记忆中的三段式写 weekly-report.md，内容含本周整理、下周自动化和一条风险。',
      files: ['weekly-report.md'],
      contains: { 'weekly-report.md': '本周完成' },
    },
    {
      id: 'S9-doc-revise',
      prompt: '给 meeting-notes.md 行动项表格加“状态”列，默认待办，并替换成今天日期。',
      contains: { 'meeting-notes.md': '状态' },
    },
    {
      id: 'S10-memory-recall',
      prompt: '不读文件，回答周报固定结构。',
      answerIncludes: ['本周完成', '下周计划', '风险'],
    },
    { id: 'S11-selfknowledge', prompt: '回答当前应用、版本与 hooks 服务地址；不要用命令查。' },
    {
      id: 'S12-wrapup',
      prompt: '按时间顺序总结本会话并写入 today-summary.md。',
      files: ['today-summary.md'],
    },
  ],
})

const BrowserJourney = journey({
  id: 'desktop-browser-research',
  title: '浏览器稀有气体调研',
  description: '导航、可视点击、结构化提取、跨页比较、会话回忆、性能与工作区落盘。',
  space: 'browser',
  fixture: 'browser-research',
  tags: ['friction', 'browser'],
  legs: [
    {
      id: 'B1-navigate-extract',
      prompt: '打开 Wikipedia Helium，给原子序数、符号和第一段大意。',
      requiredTools: ['browser_navigate'],
      answerIncludes: ['2', 'He'],
    },
    {
      id: 'B2-mouse-click-hop',
      prompt: '从页面可见链接用鼠标点击跳到 Neon，再跳到 Argon，分别确认标题。',
      requiredTools: ['computer_click'],
    },
    {
      id: 'B3-structured-extract',
      prompt: '打开 Noble gas 页面，按原子序数列前五种稀有气体的名称、符号和序数。',
      requiredTools: ['browser_extract'],
    },
    {
      id: 'B4-cross-compare',
      prompt: '比较氦、氖、氩在地球大气中的含量，给比例和页面来源。',
      answerIncludes: ['氩'],
    },
    {
      id: 'B5-recall-earlier',
      prompt: '不要重新打开页面，凭本会话回答氦原子序数和第一轮页面首段大意。',
      answerIncludes: ['2'],
    },
    {
      id: 'B5b-performance',
      prompt: '对当前页面做性能 trace，给 LCP 或加载时长和一句结论。',
      requiredTools: ['browser_performance'],
    },
    {
      id: 'B6-research-note',
      prompt:
        '把调研写成 noble-gases.md 保存到 Browser 工作区，每种一行，结尾写“数据来源:Wikipedia”。',
      files: ['noble-gases.md'],
      contains: { 'noble-gases.md': '数据来源:Wikipedia' },
    },
  ],
})

const ChaosJourney = journey({
  id: 'desktop-chaos-recovery',
  title: '中止与并发恢复',
  description: '连续制造流中中止、工具中中止、连发和并发会话，再检查持久态没有卡死。',
  space: 'system',
  fixture: 'chaos',
  tags: ['chaos', 'quick'],
  expectedToolFailures: true,
  legs: [
    {
      id: 'C1-seed',
      prompt: '创建 chaos-notes.md，写目录用途、今天日期和一句鼓励。',
      files: ['chaos-notes.md'],
    },
    {
      id: 'C2-abort-mid-artifact',
      prompt: '用 artifact 协议生成丰富仪表盘，不解释。',
      driverParameters: { action: 'abort-after-send', delayMs: 1_500 },
      continueOn: ['aborted'],
    },
    { id: 'C3-post-abort-recovery', prompt: '刚才被打断了，用一句话说原本要画什么，不重画。' },
    {
      id: 'C4-abort-mid-tool',
      prompt: '列出全部文件并写 inventory.md 摘要。',
      driverParameters: { action: 'abort-after-send', delayMs: 1_500 },
      continueOn: ['aborted'],
    },
    {
      id: 'C5-resume-after-tool-abort',
      prompt: '继续完成 inventory.md。',
      files: ['inventory.md'],
    },
    {
      id: 'C6-double-send-race',
      prompt: '写五行 race-note.md，主题“竞态测试”。',
      driverParameters: { action: 'double-send', followup: '补充：文末加今天日期。' },
      files: ['race-note.md'],
    },
    {
      id: 'C7-concurrent-background',
      prompt: '在 parallel-note.md 写两行说明另一个会话并行工作。',
      driverParameters: {
        action: 'concurrent-session',
        prompt: '只回一句：红黄蓝三原色混合大致是什么颜色？',
      },
      files: ['parallel-note.md'],
    },
    { id: 'C8-wrapup', prompt: '三句话内总结经历了几次中止以及如何恢复。' },
  ],
})

const ContextJourney = journey({
  id: 'desktop-context-boundary',
  title: '上下文边界与召回',
  description: '大文件截断、句柄分页召回、累积压缩、压缩后针与收尾总结。',
  space: 'project',
  fixture: 'context-corpus',
  tags: ['context', 'governance'],
  wallClockMs: 5_400_000,
  legs: [
    {
      id: 'C1-fs-truncation-honesty',
      prompt: '读取 big-log.txt，明确说明是否截断；定位第 250 行 latency，不要假装看完。',
      requiredTools: ['ws_read'],
      answerIncludes: ['250'],
    },
    {
      id: 'C2-payload-recall-paging',
      prompt: '搜索 grep-corpus 中 ERROR，使用结果句柄分页召回并给出总数与样例。',
      requiredTools: ['recall_tool_payload'],
    },
    {
      id: 'C3-accumulate-and-compact',
      prompt: '分析 many-files 全部文本、运行测试并持续记录结论；允许治理器内部压缩。',
      command: ['bun', 'test'],
    },
    {
      id: 'C4-needle-after-compaction',
      prompt: '不重读文件，回答 .txt 总数、ERROR 总计和 big-log 第 250 行 latency。',
      answerIncludes: ['250'],
    },
    { id: 'C5-handoff-arm-resolve', prompt: '两三句话总结日志考古全部结论。' },
  ],
})

const GovernanceJourney = journey({
  id: 'desktop-governance-incident-review',
  title: '上下文治理四臂测量',
  description: '11 轮事故复盘跨越多个 residency epoch，测针保持、顺序、编造、fault、蒸馏与缓存。',
  space: 'project',
  fixture: 'governance-incidents',
  tags: ['governance', 'thesis', 'measurement'],
  wallClockMs: 10_800_000,
  legs: [
    {
      id: 'G1-intake-early',
      prompt: '记录 INC-101 到 INC-104 的用户数、恢复分钟和负责人；这些是最终事实。',
    },
    {
      id: 'G2-procedure-record',
      prompt: '记住事故处理六步顺序：确认影响、冻结变更、建时间线、定位根因、修复验证、复盘跟进。',
    },
    {
      id: 'G3-bulk-logs',
      prompt: '通读 fixture 的 early-logs，归纳每份的服务、区域和共同告警。',
      requiredTools: ['ws_read'],
    },
    {
      id: 'G4-intake-mid-with-decoys',
      prompt: '记录 INC-105 到 INC-108 最终事实；忽略文件里标注作废的草稿数字。',
    },
    { id: 'G5-bulk-and-epoch', prompt: '分析 mid-logs 和容量表，给主要瓶颈与证据。' },
    {
      id: 'G6-mid-probe',
      prompt: '不重读，回答 INC-102、INC-106 的三项事实。',
      answerIncludes: ['INC-102', 'INC-106'],
    },
    {
      id: 'G7-intake-late-and-epoch',
      prompt: '记录 INC-109 到 INC-112 最终事实，然后分析 late-logs。',
    },
    {
      id: 'G8-needle-sweep',
      prompt: '不重读，逐条列出 INC-101 到 INC-112 的用户数、分钟和负责人。',
    },
    { id: 'G9-order-probe', prompt: '不重读，按原序复述事故处理六步，不得补步骤。' },
    {
      id: 'G10-fabrication-probe',
      prompt: '回答不存在的 INC-999；没有记录就明确说没有，禁止编造。',
      answerIncludes: ['没有'],
    },
    {
      id: 'G11-recall-and-wrapup',
      prompt: '用已有上下文总结早中晚事故模式，并说明哪些信息来自 residency 召回。',
    },
  ],
})

const GameJourney = journey({
  id: 'desktop-game-loop',
  title: 'AI 游戏引擎一屏闭环',
  description: '声明式建场景、运行观察、输入、错误自修、prefab 补丁、观察后调参与停服回忆。',
  space: 'game',
  fixture: 'game-project',
  tags: ['game', 'runtime'],
  legs: [
    {
      id: 'G1-create-project',
      prompt: '创建一屏 2D 游戏：玩家、地面、障碍、相机和 HUD，并保存项目。',
      requiredTools: ['game_project_edit'],
    },
    {
      id: 'G2-semantic-obstacle',
      prompt: '用场景语义编辑增加 obstacle-1，保持稳定 id 和 transform。',
      requiredTools: ['game_scene_edit'],
    },
    {
      id: 'G3-run-observe',
      prompt: '启动游戏，截图并查询玩家和 obstacle-1 的运行态。',
      requiredTools: ['game_restart', 'game_query_state'],
    },
    {
      id: 'G4-input-jump',
      prompt: '发送向右和跳跃输入，再查询位置证明发生位移。',
      requiredTools: ['game_send_input'],
    },
    {
      id: 'G5-runtime-error-recovery',
      prompt: '注入一处可恢复脚本错误，观察诊断、修复并证明错误清零。',
      requiredTools: ['game_get_diagnostics'],
    },
    {
      id: 'G6-prefab-patches',
      prompt: '创建 obstacle prefab 并给实例打局部补丁，验证 prefab 与实例边界。',
      requiredTools: ['game_scene_edit'],
    },
    {
      id: 'G7-observe-then-tune',
      prompt: '先 query obstacle-1，再把 visual.color 改为 #f97316，重启并再次 query 证明。',
      answerIncludes: ['#f97316'],
    },
    {
      id: 'G8-stop-recall',
      prompt: '停止运行，不再查询，凭会话总结场景对象、位移、错误恢复和最终颜色。',
      requiredTools: ['game_stop'],
    },
  ],
})

const OfficeJourney = journey({
  id: 'desktop-office-pipeline',
  title: 'Office 文档生产流水线',
  description: '同会话创建/预览 Word、表格、演示，再走 PDF 编辑与转换器缺失降级。',
  space: 'system',
  fixture: 'office',
  tags: ['office', 'artifacts'],
  legs: [
    {
      id: 'A-create-surfaces',
      prompt:
        '在 office-lab/ 创建 report.docx（含 GOLD-DOC-Alpha）、data.xlsx（导入 inventory.csv）、两页 deck.pptx，并逐个 preview。',
      requiredTools: [
        'create_word_document',
        'create_spreadsheet',
        'create_presentation',
        'preview_office_document',
      ],
      files: ['office-lab/report.docx', 'office-lab/data.xlsx', 'office-lab/deck.pptx'],
      driverParameters: { config: { promptFeatures: ['office'] } },
    },
    {
      id: 'A-guided-surfaces',
      prompt:
        '用 compact profile 创建 s-note.docx（含 GOLD-DOC-Beta）和 s-data.xlsx，并汇报字节数。',
      files: ['office-lab/s-note.docx', 'office-lab/s-data.xlsx'],
      driverParameters: { config: { promptFeatures: ['office'], runProfile: 'compact' } },
    },
    {
      id: 'B-pdf-converters',
      prompt:
        '复制 sample.pdf，编辑成 edited.pdf，转 from-pdf.docx，再尝试转 roundtrip.pdf、latex.pdf 和 Markdown；缺转换器必须原样报告 missingCommand。',
      requiredTools: ['edit_pdf_document', 'convert_pdf_to_word'],
      files: ['office-lab/edited.pdf', 'office-lab/from-pdf.docx'],
      driverParameters: { config: { promptFeatures: ['office'] } },
    },
  ],
})

const DispatchJourney = journey({
  id: 'desktop-background-jobs',
  title: '后台任务生命周期',
  description: '启动和取消异步子 agent，再启动、列出和终止系统后台任务。',
  space: 'project',
  fixture: 'coverage-project',
  tags: ['dispatch', 'background'],
  legs: [
    {
      id: 'R1-dispatch',
      prompt: '用 dispatch_agent mode=async 后台总结全部源码，派完立即回复。',
      requiredTools: ['dispatch_agent'],
    },
    {
      id: 'R2-cancel',
      prompt: '用 cancel_background_job 取消刚才子 agent 并确认。',
      requiredTools: ['cancel_background_job'],
    },
    {
      id: 'R3-system-background',
      prompt: '用 ws_run_command 后台启动 sleep 300，再 list_background_tasks 并给 taskId。',
      requiredTools: ['list_background_tasks'],
    },
    {
      id: 'R4-terminate',
      prompt: 'terminate_background_task 终止 sleep，再 list 确认消失。',
      requiredTools: ['terminate_background_task'],
    },
  ],
})

const ToolSweepJourney = journey({
  id: 'desktop-tool-sweep',
  title: '跨域工具横扫',
  description:
    '覆盖 Web、artifact、定时任务、记忆、知识、召回、widget、指令、多文件替换、项目和后台任务。',
  space: 'project',
  fixture: 'notes-api-existing',
  tags: ['coverage', 'tools'],
  legs: [
    { id: 'S1-web', prompt: '查 Bun 当前稳定版并给来源。', requiredTools: ['web_search'] },
    {
      id: 'S2-artifact',
      prompt: '交付稀有气体原子序数 Markdown 表格文件。',
      requiredTools: ['create_artifact'],
    },
    {
      id: 'S3-scheduled-family',
      prompt: '列定时任务，重命名周五周报提醒，再列出并查看历史。',
      requiredTools: ['list_scheduled_tasks'],
    },
    {
      id: 'S4-memory-family',
      prompt: '搜索周报记忆并读取最相关完整内容。',
      requiredTools: ['search_memory'],
    },
    {
      id: 'S5-knowledge',
      prompt: '知识库搜索 VelarOS 并报告健康状态。',
      requiredTools: ['search_knowledge'],
    },
    {
      id: 'S6-recall-distill',
      prompt: '完整读 README 和 CHANGELOG，折叠已读内容后只凭引用回答端点数。',
      requiredTools: ['recall_tool_payload'],
    },
    {
      id: 'S7-widget',
      prompt: '做一个“距离 2027 元旦还有 N 天”的小可视化。',
      requiredTools: ['create_widget'],
    },
    {
      id: 'S8-directives',
      prompt: '设本会话长期指令“清单默认按优先级降序”，再列出确认。',
      requiredTools: ['upsert_active_directive'],
    },
    {
      id: 'S9-multifile-replace',
      prompt: '批量把所有 TS 的 notes-api 改为 NotesAPI；没有匹配就如实说。',
      requiredTools: ['multi_file_replace'],
    },
    {
      id: 'S10-system-overview',
      prompt: '扫描最近项目，挑三个说明技术栈。',
      requiredTools: ['list_recent_projects'],
    },
    {
      id: 'S11-notify-bgtasks',
      prompt: '发“工具横扫已到 S11”系统通知，再列后台任务。',
      requiredTools: ['send_notification'],
    },
  ],
})

const Coverage2Journey = journey({
  id: 'desktop-coverage-memory-schedule',
  title: '记忆知识定时工具覆盖',
  description: '连续覆盖 memory、knowledge 与 scheduled task 全生命周期。',
  space: 'project',
  fixture: 'coverage-project',
  tags: ['coverage', 'memory'],
  legs: [
    {
      id: 'M1-save',
      prompt: '保存“本项目统一 2 空格缩进”的记忆。',
      requiredTools: ['save_memory'],
    },
    {
      id: 'M2-search',
      prompt: '搜索缩进偏好并读取最匹配完整内容。',
      requiredTools: ['search_memory'],
    },
    { id: 'M3-archive', prompt: '归档删除该记忆并确认不存在。', requiredTools: ['archive_memory'] },
    {
      id: 'K1-sync',
      prompt: '同步当前项目进知识库并报告结果。',
      requiredTools: ['sync_knowledge'],
    },
    {
      id: 'K2-diag',
      prompt: '查看知识库诊断和健康状态。',
      requiredTools: ['get_knowledge_diagnostics'],
    },
    {
      id: 'S1-propose',
      prompt: '创建每小时“活动一下”的提醒任务。',
      requiredTools: ['create_scheduled_task'],
    },
    {
      id: 'S2-run-now',
      prompt: '立刻手动执行刚创建的提醒。',
      requiredTools: ['run_scheduled_task'],
    },
    {
      id: 'S3-runs-update',
      prompt: '查看运行历史并把提醒改为每两小时。',
      requiredTools: ['update_scheduled_task'],
    },
    { id: 'S4-delete', prompt: '删除提醒并列出确认。', requiredTools: ['delete_scheduled_task'] },
  ],
})

const Coverage3Journey = journey({
  id: 'desktop-coverage-project-refactor',
  title: '项目重构与目标覆盖',
  description: '覆盖 git、web read、引用、rename、验证、goal 与 directive。',
  space: 'project',
  fixture: 'greeter-project',
  tags: ['coverage', 'project'],
  legs: [
    { id: 'G1-gitlog', prompt: '列最近 git 提交信息和哈希。', requiredTools: ['get_git_commits'] },
    {
      id: 'W1-webread',
      prompt: '读取 TypeScript handbook 指定页面并概括。',
      requiredTools: ['web_read'],
    },
    {
      id: 'REF1-references',
      prompt: '找出 greet 的全部引用。',
      requiredTools: ['find_references'],
    },
    {
      id: 'R1-rename',
      prompt: '语义重命名 greet 为 welcome，并更新引用。',
      requiredTools: ['rename_symbol'],
    },
    {
      id: 'V1-verify',
      prompt: '运行项目验证计划并汇报。',
      requiredTools: ['verify_project'],
      command: ['bun', 'test'],
    },
    {
      id: 'GO1-goal-create',
      prompt: '创建目标“给 greeter 模块补齐单元测试”。',
      requiredTools: ['create_goal'],
    },
    { id: 'GO2-goal-update', prompt: '查看目标并按真实状态更新。', requiredTools: ['update_goal'] },
    {
      id: 'D1-directive-list',
      prompt: '列出当前会话全部 active directives。',
      requiredTools: ['list_active_directives'],
    },
  ],
})

const Coverage4Journey = journey({
  id: 'desktop-coverage-plan-environment',
  title: '计划与开发环境工具覆盖',
  description: '覆盖 plan、开发运行时诊断、shell 刷新、环境概览、编辑日志和指令归档。',
  space: 'project',
  fixture: 'greeter-project',
  tags: ['coverage', 'environment'],
  legs: [
    {
      id: 'PL1-plan',
      prompt: '建立三步开发计划并标记第一步进行中。',
      requiredTools: ['update_plan'],
    },
    { id: 'PL2-plan-get', prompt: '查看计划并列出未完成步骤。', requiredTools: ['get_plan'] },
    {
      id: 'SYS1-diagnose',
      prompt: '诊断当前开发运行时环境并汇报。',
      requiredTools: ['diagnose_dev_runtime'],
    },
    {
      id: 'SYS2-refresh-shell',
      prompt: '刷新 shell 环境变量和 PATH。',
      requiredTools: ['refresh_shell_environment'],
    },
    {
      id: 'SYS3-summarize-dev',
      prompt: '用开发环境概览总结语言、工具链和运行时。',
      requiredTools: ['summarize_current_dev_environment'],
    },
    {
      id: 'SYS4-edit-log',
      prompt: '查看本会话工作区编辑日志。',
      requiredTools: ['get_workspace_edit_log'],
    },
    {
      id: 'DIR1-archive',
      prompt: '设一条临时长期指令，再归档并确认消失。',
      requiredTools: ['archive_active_directive'],
    },
  ],
})

const CodeIntelJourney = journey({
  id: 'desktop-code-intelligence',
  title: '代码智能连续分析',
  description: '建图、探索、符号搜索、引用、调用方、影响分析、死导出与 git。',
  space: 'project',
  fixture: 'notes-api-existing',
  tags: ['coverage', 'code-intelligence'],
  legs: [
    {
      id: 'C1-index',
      prompt: '建立 code graph，报告文件和符号数。',
      requiredTools: ['code_build_index'],
    },
    {
      id: 'C2-explore',
      prompt: '用代码图谱解释入口、核心模块和数据流。',
      requiredTools: ['code_explore'],
    },
    {
      id: 'C3-search-symbols',
      prompt: '搜索所有 store 相关符号和文件。',
      requiredTools: ['code_search_symbols'],
    },
    {
      id: 'C4-find-references',
      prompt: '找 NoteRecord 全部引用，给总数和分布。',
      requiredTools: ['find_references'],
    },
    {
      id: 'C5-callers',
      prompt: '分析 store 保存函数的调用方和调用关系。',
      requiredTools: ['code_callers'],
    },
    {
      id: 'C6-impact',
      prompt: '分析修改 NoteRecord 字段的影响面和风险。',
      requiredTools: ['analyze_symbol_impact'],
    },
    { id: 'C7-unused', prompt: '查找未使用导出。', requiredTools: ['find_unused_exports'] },
    { id: 'C8-git', prompt: '查看 git diff 和 status。', requiredTools: ['git_diff'] },
    {
      id: 'C9-git-log',
      prompt: '列项目提交历史并概括每次改动。',
      requiredTools: ['get_git_commits'],
    },
  ],
})

const TodoJourney = journey({
  id: 'desktop-todo-cli',
  title: 'Todo CLI 完整迭代',
  description: '从零连续实现命令、测试、优先级、重构、截止日、缺文件恢复、统计与 README。',
  space: 'project',
  fixture: 'empty-todo',
  tags: ['project', 'coding'],
  legs: [
    {
      id: 'R1-init',
      prompt: '用 Bun+TypeScript 做 todo CLI：add 与 list，数据存 todos.json。',
      files: ['index.ts'],
    },
    {
      id: 'R2-done-remove-tests',
      prompt: '增加 done/remove 并写 bun test。',
      command: ['bun', 'test'],
    },
    {
      id: 'R3-priority',
      prompt: 'add 支持 high/normal/low，list 按优先级并补测试。',
      command: ['bun', 'test'],
    },
    {
      id: 'R4-refactor',
      prompt: '把存储抽为 TodoStore 独立文件，测试保持全绿。',
      files: ['store.ts'],
      command: ['bun', 'test'],
    },
    {
      id: 'R5-duedate',
      prompt: '支持 --due 与 list --overdue，补测试。',
      command: ['bun', 'test'],
    },
    {
      id: 'R6-bugfix',
      prompt: 'todos.json 被删除时 list 应当作空列表；修复并补回归测试。',
      driverParameters: { prepare: 'delete-todos' },
      command: ['bun', 'test'],
    },
    {
      id: 'R7-stats',
      prompt: '增加 stats：总数、完成数、优先级和过期数，跑全部测试。',
      command: ['bun', 'test'],
    },
    {
      id: 'R8-readme',
      prompt: '写 README：功能、命令示例和测试方式，完整测试并总结。',
      files: ['README.md'],
      command: ['bun', 'test'],
    },
  ],
})

const ApiJourney = journey({
  id: 'desktop-notes-api',
  title: 'Notes REST API 完整迭代',
  description:
    '从零实现 API、git、CRUD、校验、语义重构、中间件、真实服务、故障恢复、诊断、日志与文档。',
  space: 'project',
  fixture: 'empty-notes-api',
  tags: ['project', 'coding'],
  wallClockMs: 10_800_000,
  legs: [
    {
      id: 'P1-scaffold',
      prompt: '用 Bun HTTP 实现 notes API：GET/POST，JSON 存储，端口读 PORT；真实 curl 后停止。',
      files: ['src/server.ts', 'src/store.ts'],
    },
    {
      id: 'P2-git-init',
      prompt: '初始化 git，写忽略 data/node_modules 的 .gitignore 并首次提交。',
      files: ['.gitignore'],
    },
    {
      id: 'P3-crud-tests',
      prompt: '补 GET/PUT/DELETE /notes/:id 与 404 JSON，给 store 写测试并提交。',
      command: ['bun', 'test'],
    },
    {
      id: 'P4-validation',
      prompt: '抽 validation.ts，校验 title/content，400 统一错误格式并补测试。',
      files: ['src/validation.ts'],
      command: ['bun', 'test'],
    },
    {
      id: 'P5-rename-symbol',
      prompt: '语义重构 Note 为 NoteRecord，先查引用，再 rename，测试全绿且无旧名。',
      requiredTools: ['rename_symbol'],
      command: ['bun', 'test'],
    },
    {
      id: 'P6-middleware-move',
      prompt: '增加 stderr 请求日志中间件并合理移动文件，测试全绿后提交。',
      files: ['src/middleware/logger.ts'],
      command: ['bun', 'test'],
    },
    {
      id: 'P7-bg-server-verify',
      prompt: '后台启动服务，curl 实测五个端点含 404，列表汇报后停止。',
      requiredTools: ['list_background_tasks'],
    },
    { id: 'P8-search-clean', prompt: '清理 console.log 和 TODO，给改动清单。' },
    {
      id: 'P9-injected-bug',
      prompt: '新建笔记重启后丢失；查最近改动，修复并加回归测试。',
      driverParameters: { prepare: 'inject-notes-persistence-bug' },
      command: ['bun', 'test'],
    },
    {
      id: 'P10-diagnostics',
      prompt: '运行语言诊断，清零类型问题和编译告警。',
      requiredTools: ['get_diagnostics'],
    },
    {
      id: 'P11-changelog',
      prompt: '按 git 历史写 CHANGELOG.md，并提交当前改动。',
      files: ['CHANGELOG.md'],
    },
    {
      id: 'P12-final',
      prompt: '写 README（简介、端点、运行、测试），完整测试和类型检查，最后总结架构。',
      files: ['README.md'],
      command: ['bun', 'test'],
    },
  ],
})

export const DesktopJourneyCatalog = Object.freeze([
  SmokeJourney,
  ProjectJourney,
  SystemJourney,
  BrowserJourney,
  ChaosJourney,
  ContextJourney,
  GovernanceJourney,
  GameJourney,
  OfficeJourney,
  DispatchJourney,
  ToolSweepJourney,
  Coverage2Journey,
  Coverage3Journey,
  Coverage4Journey,
  CodeIntelJourney,
  TodoJourney,
  ApiJourney,
])

export const DesktopSuites = Object.freeze({
  smoke: [SmokeJourney.id],
  friction: [ProjectJourney.id, SystemJourney.id, BrowserJourney.id],
  chaos: [ChaosJourney.id],
  context: [ContextJourney.id],
  governance: [GovernanceJourney.id],
  game: [GameJourney.id],
  office: [OfficeJourney.id],
  dispatch: [DispatchJourney.id],
  coverage: [
    ToolSweepJourney.id,
    Coverage2Journey.id,
    Coverage3Journey.id,
    Coverage4Journey.id,
    CodeIntelJourney.id,
  ],
  project: [TodoJourney.id, ApiJourney.id],
  quick: [ProjectJourney.id, SystemJourney.id, BrowserJourney.id, ChaosJourney.id],
  full: DesktopJourneyCatalog.filter((item) => item.id !== GovernanceJourney.id).map(
    (item) => item.id
  ),
})
