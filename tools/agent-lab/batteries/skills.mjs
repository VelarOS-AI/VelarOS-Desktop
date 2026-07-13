// 6 个内置任务型 skill 实跑电池:验证选中注入(全文标记出现在 provider turns)+
// 行为大致遵循技能流程(关键工具族被触发)+ 零调用失败。
import { mkdirSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { finalText } from '../analyze.mjs'
import { command, ensureBridgeAlive, waitForTranscript, waitIdle } from '../client.mjs'

const PROJ = join(homedir(), 'VelarLab', 'coverage2-proj')
const RUN_DIR = join(dirname(fileURLToPath(import.meta.url)), 'runs', `skills-battery-${Date.now()}`)

const Cases = [
  {
    skill: 'parallel-research',
    marker: '并行调研与收口',
    expectTools: ['dispatch_agent'],
    workspaceRoot: PROJ,
    message: '并行调研:分别摸底本项目的「源码结构」和「测试与工程配置」两个独立子问题,按技能流程派发收口,最后合并成一页速览给我。',
  },
  {
    skill: 'long-job-background',
    marker: '长任务后台化',
    expectTools: ['dispatch_agent', 'run_background', 'ws_run_command'],
    workspaceRoot: PROJ,
    message: '把本项目的测试套件放到后台跑,不要阻塞对话;跑完把结果汇总给我。',
  },
  {
    skill: 'task-memory-distill',
    marker: '任务经验沉淀',
    expectTools: ['memory'],
    workspaceRoot: PROJ,
    message: '沉淀经验:本项目用 2 空格缩进、bun 跑测试、提交信息用中文;按你的经验沉淀流程把值得复用的部分记下来。',
  },
  {
    skill: 'web-data-harvest',
    marker: '网页数据采集成表',
    expectTools: ['web_read', 'web_search'],
    message: '从 https://example.com 采集页面标题与正文要点,按技能流程整理成一张小表给我。',
  },
  {
    skill: 'project-onboarding',
    marker: '项目上手速览',
    expectTools: ['ws_read', 'list_files', 'ws_search'],
    workspaceRoot: PROJ,
    message: '帮我快速上手这个项目:结构、入口、怎么跑测试,按上手速览流程给我一页纸。',
  },
  {
    skill: 'safe-refactor',
    marker: '安全重构执行',
    expectTools: ['ws_edit'],
    workspaceRoot: PROJ,
    message: '把 src/greeter.ts 里的主函数重命名为更语义化的名字(含调用点/测试同步更新),按安全重构流程走,重构完跑测试确认。',
  },
]

function walkStrings(node, out) {
  if (typeof node === 'string') { out.push(node); return }
  if (Array.isArray(node)) { for (const x of node) walkStrings(x, out); return }
  if (node && typeof node === 'object') for (const v of Object.values(node)) walkStrings(v, out)
}

async function inspect(sessionId, kase) {
  const r = await command({ kind: 'get_debug', sessionId, limit: 12, full: true }).catch(() => null)
  const turns = r?.data?.turns ?? []
  const strings = []
  walkStrings(turns, strings)
  const blob = strings.join('\n')
  const injected = blob.includes(kase.marker)
  const fired = new Set()
  let failCount = 0
  for (const t of turns) {
    for (const m of t.messages ?? []) {
      if (!Array.isArray(m?.content)) continue
      for (const p of m.content) {
        if (p?.type === 'tool-call') fired.add(p.toolName)
        if (p?.type === 'tool-result') {
          const s = JSON.stringify(p.output ?? '')
          if (/isError|tool_execution_failed|schema_validation_failed/.test(s)) failCount += 1
        }
      }
    }
  }
  const firedList = [...fired]
  const expectHit = kase.expectTools.some((want) => firedList.some((f) => f?.includes(want)))
  return { injected, fired: firedList, expectHit, failCount }
}

async function main() {
  await ensureBridgeAlive()
  mkdirSync(RUN_DIR, { recursive: true })
  const records = []
  for (const kase of Cases) {
    const sid = `skill-${kase.skill}-${Date.now()}`
    const startedAt = Date.now()
    console.info(`\n── ${kase.skill} ──`)
    const sent = await command({
      kind: 'send_task',
      sessionId: sid,
      message: kase.message,
      ...(kase.workspaceRoot ? { workspaceRoot: kase.workspaceRoot } : {}),
      config: { selectedSkillIds: [kase.skill] },
    })
    if (!sent?.ok) {
      console.info(`  ⚠ send 失败: ${JSON.stringify(sent?.error)}`)
      records.push({ skill: kase.skill, sendFailed: true })
      continue
    }
    const wait = await waitIdle(sid, { timeoutMs: 420_000, autoApprove: true })
    await waitForTranscript(sid, (t) => finalText(t ?? {}).trim().length > 0, { timeoutMs: 20_000 }).catch(() => {})
    const res = await inspect(sid, kase)
    const verdict = res.injected && res.expectHit && res.failCount === 0 ? 'PASS' : 'CHECK'
    records.push({
      skill: kase.skill,
      sessionId: sid,
      durationMs: Date.now() - startedAt,
      timedOut: !!wait.timedOut,
      ...res,
      verdict,
    })
    console.info(
      `  ${verdict} · 注入=${res.injected} · 期望工具族命中=${res.expectHit} · 失败=${res.failCount} · fired=[${res.fired.join(',')}] · ${Math.round((Date.now() - startedAt) / 1000)}s`
    )
    await writeFile(join(RUN_DIR, 'progress.json'), JSON.stringify(records, null, 2))
  }
  await writeFile(join(RUN_DIR, 'report.json'), JSON.stringify(records, null, 2))
  const pass = records.filter((r) => r.verdict === 'PASS').length
  console.info(`\n▶ skills 电池完成 ${pass}/${records.length} PASS · ${RUN_DIR}/report.json`)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
