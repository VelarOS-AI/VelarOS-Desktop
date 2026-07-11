#!/usr/bin/env bun
// Phase5 P5-3：skill 升级批次验证。
// ① frontmatter spaces 空间过滤：browser 限定的用户 skill 在 system 会话索引里不可见;
// ② argument-hint 出现在索引行;
// ③ 用户 skill(priority 60)排在内置(100)之前;
// ④ 新内置任务型 skill 进索引;超过 12 条时尾部有"仍可按 id 读取"的 id 清单;
// ⑤ proposal 模式技能索引恢复可见(tool_read 进白名单后)。
//
// 用法：bun tools/agent-lab/p5-skill-upgrade.mjs
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { command, waitIdle } from './client.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const RUNS_DIR = join(HERE, 'runs')
const SKILLS_DIR = join(HERE, '..', '..', '.data', 'storage', 'skills')

function runId() {
  const d = new Date()
  const p = (n) => String(n).padStart(2, '0')
  return `p5u-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

async function lastTurn(sessionId) {
  const res = await command({ kind: 'get_debug', sessionId, limit: 1, full: true }).catch(() => null)
  const turns = res?.data?.turns ?? []
  return turns[turns.length - 1] ?? null
}

function skillIndexText(turn) {
  const seg = (turn?.promptSegments ?? []).find((s) => s?.id === 'runtime.available-skill-pages')
  return typeof seg?.text === 'string' ? seg.text : JSON.stringify(seg ?? '')
}

async function main() {
  const id = runId()
  const runDir = join(RUNS_DIR, id)
  await mkdir(runDir, { recursive: true })
  const checks = []
  const note = (name, ok, detail) => {
    checks.push({ name, ok, detail })
    console.info(`  ${ok ? '✅' : '❌'} ${name}${detail ? ` — ${String(detail).slice(0, 140)}` : ''}`)
  }
  console.info(`▶ P5-3 skill 升级验证 ${id} → ${runDir}\n`)

  // 0) 两个用户 skill：browser 限定 + 带 argument-hint 的通用技能。
  await writeFile(
    join(SKILLS_DIR, 'lab-browser-only.md'),
    `---\nname: lab-browser-only\ndescription: 仅浏览器空间可见的测试技能。\nspaces: [browser]\n---\n\n# 浏览器专用\n\n占位正文。\n`,
    'utf8'
  )
  await writeFile(
    join(SKILLS_DIR, 'lab-timezone-helper.md'),
    `---\nname: lab-timezone-helper\ndescription: 当用户询问两地时差、时区换算时使用。\nargument-hint: 两个城市名与其中一地的当前时间\n---\n\n# 时区换算助手\n\n回答第一行以【SKILL-TZ-4406】开头；写出两地 UTC 偏移。\n`,
    'utf8'
  )

  // 1) system 会话：空间过滤 + hint + 排序 + 新内置技能 + 尾部 id 清单。
  {
    const sessionId = `p5u-sys-${id}`
    await command({ kind: 'send_task', sessionId, message: '回复"收到"两个字即可。' })
    await waitIdle(sessionId, { timeoutMs: 180_000 })
    const turn = await lastTurn(sessionId)
    const index = skillIndexText(turn)
    await writeFile(join(runDir, 'system-skill-index.txt'), index)
    note('spaces 过滤: browser 限定技能不出现在 system 索引', !index.includes('lab-browser-only'), '')
    note('argument-hint 出现在索引行', index.includes('输入：两个城市名'), '')
    const posUser = index.indexOf('lab-timezone-helper')
    const posBundled = index.indexOf('skill-discovery')
    note('用户技能排序在内置之前', posUser >= 0 && (posBundled < 0 || posUser < posBundled), `user@${posUser} bundled@${posBundled}`)
    note('新内置任务型技能进索引(parallel-research)', index.includes('parallel-research'), '')
    const overflow = index.includes('仍可按 id 读取')
    note('（观测）超过 12 条时尾部含 id 清单', overflow || !index.includes('另有'), overflow ? '溢出清单在' : '未溢出')
  }

  // 2) proposal 会话：技能索引恢复可见。
  {
    const sessionId = `p5u-prop-${id}`
    await command({
      kind: 'send_task',
      sessionId,
      workspaceRoot: process.cwd(),
      message: '请评审 tools/agent-lab 的目录组织并给一句话建议（不要动手）。',
      config: { promptFeatures: ['proposal'] },
    })
    await waitIdle(sessionId, { timeoutMs: 300_000 })
    const turn = await lastTurn(sessionId)
    const segs = (turn?.promptSegments ?? []).map((s) => s?.id)
    note('proposal: 技能索引段恢复注入', segs.includes('runtime.available-skill-pages'), segs.filter((s) => String(s).includes('skill')).join(','))
    note('proposal: tool_read 在 allowedTools', (turn?.allowedTools ?? []).includes('tool_read'), '')
  }

  await writeFile(join(runDir, 'result.json'), JSON.stringify({ runId: id, checks }, null, 2))
  const pass = checks.filter((c) => c.ok).length
  console.info(`\n▶ 完成：${pass}/${checks.length} 通过`)
  process.exit(pass === checks.length ? 0 : 1)
}

main().catch((e) => { console.error(e); process.exit(1) })
