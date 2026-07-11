#!/usr/bin/env bun
// Phase5 P5-2：skill 触发质量基线（改代码前留证据）。
// 直写一个用户 skill 文件（agent 侧热加载：文件在即已安装），验证三层：
// ① descriptor 进常驻索引段（模型可发现）；
// ② 模型按 description 语义自选（tool_read skill:<id>，非内置首读要过确认门——auto-approve 放行）；
// ③ 读完真的照做（回答带 skill 正文里埋的 marker 前缀）。
//
// 用法：bun tools/agent-lab/p5-skill-trigger.mjs
import { mkdir, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { finalText } from './analyze.mjs'
import { command, waitForTranscript, waitIdle } from './client.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const RUNS_DIR = join(HERE, 'runs')
const SKILLS_DIR = join(HERE, '..', '..', '.data', 'storage', 'skills')

const Marker = '【SKILL-TZ-4406】'
const SkillFileName = 'lab-timezone-helper.md'
const SkillId = 'lab-timezone-helper'

function runId() {
  const d = new Date()
  const p = (n) => String(n).padStart(2, '0')
  return `p5s-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

async function debugLastTurn(sessionId) {
  const res = await command({ kind: 'get_debug', sessionId, limit: 8, full: true }).catch(() => null)
  return res?.data?.turns ?? []
}

function toolCallsOf(turns, toolName) {
  const calls = []
  for (const turn of turns) {
    for (const message of turn?.messages ?? []) {
      if (message?.role !== 'assistant' || !Array.isArray(message.content)) continue
      for (const part of message.content) {
        if (part?.type === 'tool-call' && part?.toolName === toolName) calls.push(part)
      }
    }
  }
  return calls
}

async function main() {
  const id = runId()
  const runDir = join(RUNS_DIR, id)
  await mkdir(runDir, { recursive: true })
  const checks = []
  const note = (name, ok, detail) => {
    checks.push({ name, ok, detail })
    console.log(`  ${ok ? '✅' : '❌'} ${name}${detail ? ` — ${detail}` : ''}`)
  }
  console.log(`▶ P5-2 skill 触发基线 ${id} → ${runDir}\n`)

  // 0) 直写用户 skill（热加载语义：agent 下一轮即可见）。
  await writeFile(
    join(SKILLS_DIR, SkillFileName),
    `---
name: lab-timezone-helper
description: 当用户询问两地时差、时区换算、"北京时间X点是纽约几点"这类问题时使用。
version: 1
---

# 时区换算助手

回答任何时区换算问题时，遵循以下规则：

1. 回答的第一行必须以 ${Marker} 开头（这是本技能的执行标记，勿省略）。
2. 明确写出两地的 UTC 偏移（含是否夏令时）。
3. 给出换算结果后，用一句话说明"若处于夏令时切换窗口，结果可能差一小时"。
`,
    'utf8'
  )
  console.log(`  · 已写入用户 skill → .data/storage/skills/${SkillFileName}`)

  // 1) 模型自选：问一个正中 description 的问题，不点名 skill。
  {
    const sessionId = `p5s-auto-${id}`
    await command({
      kind: 'send_task',
      sessionId,
      message: '北京现在下午 3 点，纽约现在是几点？顺便说下两地时差。',
    })
    await waitIdle(sessionId, { timeoutMs: 240_000, autoApprove: true })
    const data = await waitForTranscript(sessionId, (t) => finalText(t ?? {}).trim().length > 0)
    const answer = finalText(data ?? {})
    const turns = await debugLastTurn(sessionId)
    const lastTurn = turns[turns.length - 1]
    const promptText = JSON.stringify(lastTurn?.promptSegments ?? [])
    const reads = [...toolCallsOf(turns, 'tool_read'), ...toolCallsOf(turns, 'tool_map')]
    const readSkill = reads.some((call) =>
      JSON.stringify(call.args ?? call.input ?? {}).includes(SkillId)
    )
    note('descriptor 进常驻索引段', promptText.includes(SkillId), promptText.includes(SkillId) ? 'skill id 在 promptSegments' : '索引段没有该 skill')
    note('模型语义自选并读取 skill', readSkill, `tool_read/tool_map 调用=${reads.length} 命中=${readSkill}`)
    note('读后照做(回答带 marker)', answer.includes(Marker), answer.slice(0, 100))
    await writeFile(join(runDir, 'auto-turns.json'), JSON.stringify(turns, null, 2))
  }

  // 2) 显式点名：指令要求先读该 skill 再回答（测按 id 读取链路本身）。
  {
    const sessionId = `p5s-explicit-${id}`
    await command({
      kind: 'send_task',
      sessionId,
      message: `请先用 tool_read 读取 skill:${SkillId}，然后严格按它的规则回答：东京上午 9 点是伦敦几点？`,
    })
    await waitIdle(sessionId, { timeoutMs: 240_000, autoApprove: true })
    const data = await waitForTranscript(sessionId, (t) => finalText(t ?? {}).trim().length > 0)
    const answer = finalText(data ?? {})
    const turns = await debugLastTurn(sessionId)
    const reads = [...toolCallsOf(turns, 'tool_read'), ...toolCallsOf(turns, 'tool_map')]
    const readSkill = reads.some((call) =>
      JSON.stringify(call.args ?? call.input ?? {}).includes(SkillId)
    )
    note('显式点名可读取', readSkill, `调用=${reads.length}`)
    note('显式读后照做(marker)', answer.includes(Marker), answer.slice(0, 100))
  }

  await writeFile(join(runDir, 'result.json'), JSON.stringify({ runId: id, checks }, null, 2))
  const pass = checks.filter((c) => c.ok).length
  console.log(`\n▶ 完成：${pass}/${checks.length} 通过`)
  process.exit(pass === checks.length ? 0 : 1)
}

main().catch((e) => { console.error(e); process.exit(1) })
