// 一次性:只跑计划模式任务,验证 scaffold 不再冲掉模型手写计划(operator-execute clobber 消失)。
import { finalText } from './analyze.mjs'
import { command, waitForTranscript,waitIdle } from './client.mjs'

const PROJ = process.env.FRICTION_PROJ || '/Users/mac/WebstormProjects/VelarOS-Desktop/tools/agent-lab/fixture-proj'

const sid = `verify-plan-fix-${Date.now()}`
console.info(`session: ${sid}`)

const sent = await command({
  kind: 'send_task',
  sessionId: sid,
  message:
    '计划模式:把"给项目加 README badges + CONTRIBUTING + issue 模板"拆成计划,逐步执行并更新计划状态到全部完成。不用真做,演示计划全流程。',
  workspaceRoot: PROJ,
  config: { promptFeatures: ['plan'] },
})
if (!sent?.ok) {
  console.error('send 失败:', JSON.stringify(sent?.error))
  process.exit(1)
}

const wait = await waitIdle(sid, { timeoutMs: 300_000, autoApprove: true })
await waitForTranscript(sid, (t) => finalText(t ?? {}).trim().length > 0, { timeoutMs: 20_000 }).catch(
  () => {}
)

const r = await command({ kind: 'get_debug', sessionId: sid, limit: 12, full: true })
let calls = 0
let fails = 0
let clobber = 0
const seq = []
for (const t of r?.data?.turns ?? []) {
  for (const m of t.messages ?? []) {
    if (!Array.isArray(m?.content)) continue
    for (const p of m.content) {
      if (p?.type === 'tool-call' && p.toolName === 'update_plan') calls++
      if (p?.type === 'tool-result' && p.toolName === 'update_plan') {
        const out = p.output?.value ?? p.output ?? ''
        const s = typeof out === 'string' ? out : JSON.stringify(out)
        if (/tool_execution_failed|VALIDATION|No plan step matches/.test(s)) fails++
        if (/operator-execute|执行系统任务/.test(s)) clobber++
        let titles = '?'
        try {
          const o = JSON.parse(typeof out === 'string' ? out : JSON.stringify(out))
          const plan = o.plan ?? []
          titles = Array.isArray(plan) ? plan.map((x) => `${(x.title ?? '?').slice(0, 10)}/${x.status}`).join(',') : '?'
        } catch {}
        seq.push(`  ${o_status(s)} ${titles}`)
      }
    }
  }
}
function o_status(s) {
  if (/tool_execution_failed|VALIDATION|No plan step/.test(s)) return 'FAIL'
  if (/operator-execute|执行系统任务/.test(s)) return 'CLOBBER'
  return 'ok  '
}
console.info('\n── update_plan 结果序列 ──')
for (const line of seq) console.info(line)
console.info(`\n结果: update_plan 调用 ${calls} · 失败 ${fails} · scaffold冲掉(operator-execute) ${clobber} · timedOut=${!!wait.timedOut}`)
console.info(clobber === 0 && fails === 0 ? '✅ 修复生效:无 clobber、无失败' : '❌ 仍有问题(可能 app 未重载新代码)')
