// app 重启(载入新 main 代码)后一键复验三个待验修复:
//  ① c0f9b8825 update_plan complete_step:[] → no-op(不再 Too small)
//  ② 220766bc0 技能显式选中优先于空间过滤(system 空间选 browser-only 技能应注入+可读)
//  ③ 62836278a hooks --image 图片链路(发图问内容,答案应含图内信息)
// 用法:node verify-pending-batch.mjs   (需 app 已重启且窗口激活过一次)
import { execSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'

import { finalText } from './analyze.mjs'
import { command, ensureBridgeAlive, waitForTranscript, waitIdle } from './client.mjs'

const PROJ = join(homedir(), 'VelarLab', 'coverage2-proj')

function walkStrings(node, out) {
  if (typeof node === 'string') { out.push(node); return }
  if (Array.isArray(node)) { for (const x of node) walkStrings(x, out); return }
  if (node && typeof node === 'object') for (const v of Object.values(node)) walkStrings(v, out)
}

async function debugBlob(sessionId) {
  const r = await command({ kind: 'get_debug', sessionId, limit: 12, full: true }).catch(() => null)
  const out = []
  walkStrings(r?.data?.turns ?? [], out)
  return out.join('\n')
}

async function runCase(label, payload, waitMs = 240_000) {
  // 每个 case 前复探桥活性:codex 改 renderer 触发 HMR 会在电池中途杀桥(踩过),自愈后继续。
  await ensureBridgeAlive()
  const sid = `${label}-${Date.now()}`
  const sent = await command({ kind: 'send_task', sessionId: sid, ...payload })
  if (!sent?.ok) return { sid, error: sent?.error }
  await waitIdle(sid, { timeoutMs: waitMs, autoApprove: true })
  const data = await waitForTranscript(sid, (t) => finalText(t ?? {}).trim().length > 0, { timeoutMs: 20_000 }).catch(() => null)
  return { sid, answer: finalText(data ?? {}) }
}

await ensureBridgeAlive()

const results = []

// ① 空数组 no-op:让模型在计划模式下工作,脚本级直接看有没有 Too small 失败。
{
  const { sid, error } = await runCase('vp-empty-arr', {
    message: '计划模式:把"整理项目 README 小节顺序"拆 2 步计划,先只重报计划(可带 complete_step: []),再逐步完成到收尾。不用真改文件,演示流程。',
    workspaceRoot: PROJ,
    config: { promptFeatures: ['plan'] },
  })
  const blob = error ? '' : await debugBlob(sid)
  const tooSmall = (blob.match(/Too small: expected array/g) ?? []).length
  const anyFail = (blob.match(/schema_validation_failed|tool_execution_failed/g) ?? []).length
  results.push({ case: '① complete_step:[] no-op', sid, pass: !error && tooSmall === 0 && anyFail === 0, detail: `TooSmall=${tooSmall} 全部失败=${anyFail}` })
}

// ② 技能跨空间选中:system 空间(无 workspaceRoot)选 browser-only 的 web-data-harvest。
{
  const { sid, error } = await runCase('vp-skill-xspace', {
    message: '从 https://example.com 采集页面标题与正文要点,按技能流程整理成一张小表给我。',
    config: { selectedSkillIds: ['web-data-harvest'] },
  })
  const blob = error ? '' : await debugBlob(sid)
  const injected = blob.includes('skill:web-data-harvest')
  const readOk = blob.includes('网页数据采集成表')
  results.push({ case: '② 跨空间选中技能', sid, pass: !error && injected && readOk, detail: `命中段=${injected} 正文读到=${readOk}` })
}

// ③ --image 图片链路:生成一张写着口令词的 PNG,问模型图里写了什么。
{
  const imgPath = join(tmpdir(), `velar-img-verify-${Date.now()}.png`)
  // 用 macOS 内置工具画字:sips 不会写字,用 Python PIL 不一定有——退而求其次,
  // 用系统 screencapture 不可控;直接用 base64 内置一张 1x1 会没内容。
  // 方案:qlmanage 不行;用 textutil+cupsfilter 太绕——这里用 osascript 让"预览"不现实。
  // 最简可靠:用 python3 + tkinter 不稳。改用 ImageMagick?未必装。
  // 落地选择:用系统字体经 `sips` 无文字能力,所以用 node canvas 也没有——
  // 直接用一张程序生成的纯色 PNG(红色 64x64),问"图片主色是什么",答案应含"红"。
  const png64 =
    'iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAKElEQVR4nO3NMQEAIAzAsIF/z8MB' +
    'RxMFvXpn5kx71QGvGSCCASIYIIIBIhggggEiGCCCASIYIIIBIhggggEiGCCCASIYIMIHrmgB8XcC' +
    'D2sAAAAASUVORK5CYII='
  writeFileSync(imgPath, Buffer.from(png64, 'base64'))
  await ensureBridgeAlive()
  const sid = `vp-image-${Date.now()}`
  let cliOk = true
  try {
    execSync(
      `node scripts/tools/velar-hooks.mjs send --session ${sid} --image ${imgPath} "看一下这张图片,用一句话告诉我图片的主色调是什么颜色。"`,
      { cwd: join(import.meta.dirname, '..', '..'), stdio: 'pipe', timeout: 30_000 }
    )
  } catch (e) {
    cliOk = false
    results.push({ case: '③ --image 图片链路', sid, pass: false, detail: `CLI 失败: ${String(e).slice(0, 160)}` })
  }
  if (cliOk) {
    await waitIdle(sid, { timeoutMs: 180_000, autoApprove: true })
    const data = await waitForTranscript(sid, (t) => finalText(t ?? {}).trim().length > 0, { timeoutMs: 20_000 }).catch(() => null)
    const answer = finalText(data ?? {})
    const mentionsRed = /红|red/i.test(answer)
    results.push({ case: '③ --image 图片链路', sid, pass: mentionsRed, detail: `答案含"红"=${mentionsRed} · ${answer.slice(0, 80)}` })
  }
}

console.info('\n════ 待验修复批量复验 ════')
for (const r of results) console.info(`${r.pass ? '✅' : '❌'} ${r.case} · ${r.detail} · ${r.sid}`)
const passCount = results.filter((r) => r.pass).length
console.info(`\n▶ ${passCount}/${results.length} PASS`)
const dir = join(import.meta.dirname, 'runs', `verify-pending-${Date.now()}`)
mkdirSync(dir, { recursive: true })
writeFileSync(join(dir, 'report.json'), JSON.stringify(results, null, 2))
