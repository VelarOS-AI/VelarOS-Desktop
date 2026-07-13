#!/usr/bin/env bun
// 后台 job 生命周期收尾覆盖:cancel_background_job(内核 job=dispatch_agent async)
// + terminate_background_task(系统后台任务=长命令)。都需先起再收。
import { command, waitIdle } from '../client.mjs'

const SESSION = `bgjob-${Date.now()}`
const PROJ = '/Users/mac/VelarLab/coverage2-proj'

async function firedAndErrors(sessionId) {
  const r = await command({ kind: 'get_debug', sessionId, limit: 6, full: true }).catch(() => null)
  const fired = new Set()
  const errors = []
  for (const t of r?.data?.turns ?? []) {
    for (const m of t.messages ?? []) {
      if (!Array.isArray(m?.content)) continue
      for (const p of m.content) {
        if (p?.type === 'tool-call') fired.add(p.toolName)
        if (p?.type === 'tool-result') {
          const s = JSON.stringify(p.output ?? '').slice(0, 500)
          if (/isError|tool_execution_failed|VALIDATION|"error"/.test(s))
            errors.push({ tool: p.toolName, sample: s.slice(0, 180) })
        }
      }
    }
  }
  return { fired: [...fired], errors }
}

async function drive(message, config) {
  const sent = await command({
    kind: 'send_task',
    sessionId: SESSION,
    message,
    workspaceRoot: PROJ,
    ...(config ? { config } : {}),
  })
  if (!sent?.ok) throw new Error(`send 失败: ${JSON.stringify(sent?.error)}`)
  await waitIdle(SESSION, { timeoutMs: 240_000, autoApprove: true })
}

async function main() {
  console.info('▶ bg-job 收尾覆盖', SESSION)

  // R1:起一个 async 子 agent(慢任务),让它在后台跑
  await drive(
    '用 dispatch_agent 以 mode=async 在后台派一个子 agent,任务是"逐行仔细通读并总结这个项目的所有源码文件,尽量详尽"。派完后你先别等它,直接回复"已在后台派发"。'
  )
  let fe = await firedAndErrors(SESSION)
  console.info('  R1 dispatch_agent fired:', fe.fired.includes('dispatch_agent'))

  // R2:取消那个后台 job
  await drive('刚才后台派的那个子 agent 不用跑了,用 cancel_background_job 把它取消掉,确认取消。')
  fe = await firedAndErrors(SESSION)
  const cancelOk = fe.fired.includes('cancel_background_job')
  console.info(`  R2 cancel_background_job fired: ${cancelOk}`)

  // R3:起一个系统后台任务(长命令)
  await drive(
    '用 ws_run_command 在后台起一个长命令:sleep 300(后台运行,别阻塞)。起好后用 list_background_tasks 列出确认它在跑,把 taskId 告诉我。'
  )
  fe = await firedAndErrors(SESSION)
  console.info('  R3 list_background_tasks fired:', fe.fired.includes('list_background_tasks'))

  // R4:终止那个系统后台任务
  await drive('刚才那个 sleep 300 后台任务用 terminate_background_task 终止掉,终止后再 list 一次确认没了。')
  fe = await firedAndErrors(SESSION)
  const termOk = fe.fired.includes('terminate_background_task')
  console.info(`  R4 terminate_background_task fired: ${termOk}`)

  console.info('\n▶ 结果:')
  console.info(`  cancel_background_job: ${cancelOk ? '✅' : '❌'}`)
  console.info(`  terminate_background_task: ${termOk ? '✅' : '❌'}`)
  const allErrors = fe.errors
  console.info(`  调用失败: ${allErrors.length ? JSON.stringify(allErrors) : '无'}`)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
