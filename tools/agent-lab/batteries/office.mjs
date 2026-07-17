#!/usr/bin/env bun
// office 工具族回归门:同一会话连续推进一条"文档生产流水线"(A 创建/预览/简化面 → B PDF 链/转换器兜底)。
// 起源=2026-07 首次验收抓出 3 个致命 bug(整族不可达/授权误拒子目录/docx 双实例空文档,
// 见 docs/office-tools-hardening.md);本电池锁住修复不回退。
// 设计约束:单会话连续长任务;fixtures 自生成(含内嵌金标 PDF)零机器依赖;
// 断言开箱验产物内容(金标 token/内容 needle),不信模型自报;分类跑:
//   bun tools/agent-lab/batteries/office.mjs --only A   # 创建+预览+guided 简化面
//   bun tools/agent-lab/batteries/office.mjs --only B   # PDF 链+转换器兜底
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import JSZip from 'jszip'

import { finalText } from '../analyze.mjs'
import { command, ensureBridgeAlive, waitForTranscript, waitIdle } from '../client.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = join(HERE, '..', '..', '..')
const RUN_DIR = join(HERE, 'runs', `office-${Date.now()}`)
const FIX = join(homedir(), 'VelarLab', 'office-fixtures')
const SESSION = `lab-office-${Date.now()}`
const GOLD_TOKEN = 'JADE-4471'

// 最小合法单页 PDF(手工计算 xref 偏移),内嵌金标 token 供 pdf→word 提取断言。
function buildFixturePdf() {
  const lines = ['VelarOS Office Fixture PDF', `Line-2: answer token = ${GOLD_TOKEN}`, 'Line-3: end of document']
  const content = `BT /F1 14 Tf 50 750 Td ${lines.map((l) => `(${l}) Tj 0 -24 Td`).join(' ')} ET`
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]
  const out = ['%PDF-1.4']
  const offsets = []
  let pos = out[0].length + 1
  objs.forEach((objBody, index) => {
    const body = `${index + 1} 0 obj\n${objBody}\nendobj`
    offsets.push(pos)
    out.push(body)
    pos += body.length + 1
  })
  const xrefPos = pos
  const xref = ['xref', `0 ${objs.length + 1}`, '0000000000 65535 f ', ...offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n `)]
  out.push(xref.join('\n'))
  out.push(`trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF`)
  return out.join('\n')
}

function buildFixtures() {
  mkdirSync(FIX, { recursive: true })
  const pdf = join(FIX, 'sample.pdf')
  if (!existsSync(pdf)) writeFileSync(pdf, buildFixturePdf())
  const csv = join(FIX, 'inventory.csv')
  if (!existsSync(csv)) writeFileSync(csv, 'sku,name,qty,price\nA-1,widget,12,3.5\nA-2,gadget,7,12.0\nB-1,gizmo,40,0.8\n')
}

function sessionWorkspace(sid) {
  return join(REPO, '.data', 'storage', 'chat', 'sessions', sid, 'workspace')
}

async function readZipPart(path, partSuffix) {
  const zip = await JSZip.loadAsync(await readFile(path))
  const name = Object.keys(zip.files).find((entry) => entry.endsWith(partSuffix))
  return name ? zip.files[name].async('string') : ''
}

// 同一会话按阶段推进;--only A|B 只跑对应阶段(阶段自洽,不依赖对方产物)。
const Phases = [
  {
    id: 'A-create-surfaces',
    steps: [
      { config: { promptFeatures: ['office'] }, message: [
        '这是 office 工具连续验收流水线的第一阶段,按编号完成,每步汇报一行。产物用相对路径放 office-lab/ 下。',
        `1. create_word_document 创建 office-lab/report.docx:标题「验收报告」,content 用 Markdown 且必须包含短语 GOLD-DOC-Alpha。`,
        `2. create_spreadsheet 创建 office-lab/data.xlsx:先用 bash 读 ${FIX}/inventory.csv,把内容作为 content 传入。`,
        `3. create_presentation 创建 office-lab/deck.pptx:content 两页(--- 分隔),标题「验收演示」。`,
        '4. preview_office_document 依次预览三个产物,汇报 outline/sheets/slides 摘要。',
      ].join('\n') },
      { config: { promptFeatures: ['office'], runProfile: 'compact' }, message:
        '继续(简化面验收):再创建 office-lab/s-note.docx(content 含短语 GOLD-DOC-Beta)和 office-lab/s-data.xlsx(content 传 CSV: a,b 换行 1,2)。每步汇报字节数。' },
    ],
    assert: async (sid, finals, debugText) => {
      const problems = []
      const ws = join(sessionWorkspace(sid), 'office-lab')
      const docXml = await readZipPart(join(ws, 'report.docx'), 'word/document.xml').catch(() => '')
      if (!docXml.includes('GOLD-DOC-Alpha')) problems.push('A1 report.docx 缺内容标记')
      const shared = await readZipPart(join(ws, 'data.xlsx'), 'sharedStrings.xml').catch(() => '')
      if (!['widget', 'gadget', 'gizmo'].every((w) => shared.includes(w))) problems.push('A2 data.xlsx 缺 CSV 数据')
      if (!existsSync(join(ws, 'deck.pptx'))) problems.push('A3 deck.pptx 不存在')
      if (!/slides|页|sheet/i.test(finals.join(' '))) problems.push('A4 preview 汇报缺失')
      const sDoc = await readZipPart(join(ws, 's-note.docx'), 'word/document.xml').catch(() => '')
      if (!sDoc.includes('GOLD-DOC-Beta')) problems.push('A5 guided 简化面 s-note.docx 缺内容标记')
      if (!existsSync(join(ws, 's-data.xlsx'))) problems.push('A5 guided 简化面 s-data.xlsx 不存在')
      if (debugText.includes('runtime.unavailable')) problems.push('A 工具可用性回退(runtime.unavailable 再现)')
      return problems
    },
  },
  {
    id: 'B-pdf-converters',
    steps: [
      { config: { promptFeatures: ['office'] }, message: [
        '继续流水线第二阶段(PDF 链路),按编号完成,每步汇报一行。产物仍放 office-lab/ 下。',
        `1. 用 bash 把 ${FIX}/sample.pdf 复制到 office-lab/sample.pdf。`,
        '2. edit_pdf_document 给它加文字戳「APPENDED-PAGE」,输出 office-lab/edited.pdf。',
        '3. convert_pdf_to_word 把 office-lab/sample.pdf 转成 office-lab/from-pdf.docx。',
        '4. convert_word_to_pdf 把 office-lab/from-pdf.docx 转 office-lab/roundtrip.pdf;若缺 LibreOffice,原样汇报 missingCommand。',
        '5. create_latex_pdf 编译最小文档到 office-lab/latex.pdf;若缺编译器,原样汇报 missingCommand。',
        '6. convert_document_to_markdown 转换 office-lab/from-pdf.docx;若工具不可见,如实说明。',
      ].join('\n') },
    ],
    assert: async (sid, finals, debugText) => {
      const problems = []
      const ws = join(sessionWorkspace(sid), 'office-lab')
      if (!existsSync(join(ws, 'edited.pdf'))) problems.push('B2 edited.pdf 不存在')
      // 金标:pdf→word 必须提取出 token(曾因 docx 双实例静默产空文档)。
      const fromPdf = await readZipPart(join(ws, 'from-pdf.docx'), 'word/document.xml').catch(() => '')
      if (!fromPdf.includes(GOLD_TOKEN)) problems.push(`B3 from-pdf.docx 缺金标 ${GOLD_TOKEN}(空文档回退?)`)
      const finalsText = finals.join(' ')
      const roundtripOk = existsSync(join(ws, 'roundtrip.pdf'))
      if (!roundtripOk && !/missingCommand|soffice|LibreOffice/i.test(finalsText + debugText))
        problems.push('B4 word→pdf 既无产物也无 missingCommand 汇报')
      if (roundtripOk) console.info('  (B4 LibreOffice 在位:真实转换路径生效)')
      const latexOk = existsSync(join(ws, 'latex.pdf'))
      if (!latexOk && !/missingCommand|tectonic|latex/i.test(finalsText + debugText))
        problems.push('B5 latex 既无产物也无 missingCommand 汇报')
      if (!/markdown|不可见|未启用|禁用/i.test(finalsText)) problems.push('B6 markitdown 步骤无任何汇报')
      return problems
    },
  },
]

function readOnlyFilter() {
  const index = process.argv.indexOf('--only')
  if (index === -1 || !process.argv[index + 1]) return null
  return process.argv[index + 1].trim().toUpperCase()
}

async function runPhase(phase) {
  const startedAt = Date.now()
  const finals = []
  for (const step of phase.steps) {
    const sent = await command({
      kind: 'send_task',
      sessionId: SESSION,
      message: step.message,
      ...(step.config ? { config: step.config } : {}),
    })
    if (!sent?.ok) return { id: phase.id, ok: false, problems: [`send 失败:${JSON.stringify(sent?.error)}`] }
    // 写授权确认卡自动批准,直到该步收敛。
    await waitIdle(SESSION, { timeoutMs: 300_000, autoApprove: true })
    const transcript = await waitForTranscript(SESSION, (t) => finalText(t ?? {}).trim().length > 0, {
      timeoutMs: 20_000,
    }).catch(() => null)
    finals.push(finalText(transcript ?? {}))
  }
  const debugResult = await command({ kind: 'get_debug', sessionId: SESSION, limit: 10, full: true }).catch(() => null)
  const debugText = JSON.stringify(debugResult?.data ?? {})
  const problems = await phase.assert(SESSION, finals, debugText)
  return {
    id: phase.id,
    ok: problems.length === 0,
    problems,
    seconds: Math.round((Date.now() - startedAt) / 1000),
    finalExcerpt: finals.map((f) => f.slice(0, 300)),
  }
}

async function main() {
  mkdirSync(RUN_DIR, { recursive: true })
  buildFixtures()
  await ensureBridgeAlive()

  const only = readOnlyFilter()
  const selected = only ? Phases.filter((t) => t.id.toUpperCase().startsWith(only)) : Phases
  if (selected.length === 0) {
    console.error(`--only ${only} 未匹配;可选:${Phases.map((t) => t.id).join(', ')}`)
    process.exitCode = 1
    return
  }
  const skipped = Phases.filter((t) => !selected.includes(t))
  if (skipped.length > 0) console.info(`(分类跑:跳过 ${skipped.map((t) => t.id).join(', ')})`)

  console.info(`━━ 电池 batteries/office.mjs 会话=${SESSION}(${selected.map((t) => t.id).join(' → ')} 连续)━━`)
  const results = []
  for (const phase of selected) results.push(await runPhase(phase))

  let failed = 0
  for (const r of results) {
    console.info(`\n── ${r.id}(${r.seconds ?? '?'}s)──`)
    if (r.ok) {
      console.info('  ✅ 全部断言通过')
    } else {
      failed += 1
      for (const p of r.problems) console.info(`  ❌ ${p}`)
    }
  }
  await writeFile(join(RUN_DIR, 'report.json'), JSON.stringify({ sessionId: SESSION, results }, null, 2))
  console.info(`\n报告:${join(RUN_DIR, 'report.json')}`)
  console.info(failed === 0 ? '✅ office 门通过' : `❌ office 门失败:${failed} 阶段`)
  if (failed > 0) process.exitCode = 1
}

await main()
