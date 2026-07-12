// FolderRegistry 并发写锤测:N 路全新会话同时 send(每路都触发"新建 folder+成员+落盘"),
// 断言:①全部会话可寻址(sessionFound)②folders 注册表 JSON 完整、无丢条目。
// 背景:Phase 3 疑点「FolderRegistry 写无串行化」,当时无 repro;本脚本给出可重复锤。
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { command, ensureBridgeAlive, waitIdle } from './client.mjs'

const N = 6
const REG = join(process.cwd(), '..', '..', '.data', 'storage', 'chat', 'folders.json')

await ensureBridgeAlive()

const stamp = Date.now()
const sids = Array.from({ length: N }, (_, i) => `hammer-reg-${stamp}-${i}`)
console.info(`并发 ${N} 路新会话同时 send…`)
const sent = await Promise.all(
  sids.map((sessionId, i) =>
    command({ kind: 'send_task', sessionId, message: `回一个数字:${i}` }).catch((e) => ({ ok: false, error: String(e) }))
  )
)
console.info('send ok:', sent.filter((s) => s?.ok).length, '/', N)

await Promise.all(sids.map((sid) => waitIdle(sid, { timeoutMs: 120_000 }).catch(() => null)))

let found = 0
for (const sid of sids) {
  const r = await command({ kind: 'get_transcript', sessionId: sid, limit: 2 }).catch(() => null)
  if (r?.data?.sessionFound) found += 1
  else console.info('  ✗ 未落地:', sid)
}

let registryOk = false
let registered = 0
try {
  const reg = JSON.parse(await readFile(REG, 'utf8'))
  const blob = JSON.stringify(reg)
  registered = sids.filter((sid) => blob.includes(sid)).length
  registryOk = true
} catch (e) {
  console.info('  ✗ 注册表读取/解析失败:', String(e).slice(0, 120))
}

console.info(`\n结果: 会话落地 ${found}/${N} · 注册表含 ${registered}/${N} · JSON 完整=${registryOk}`)
console.info(found === N && registered === N && registryOk ? '✅ 并发注册无丢失' : '❌ 疑似并发写问题,保留现场排查')
