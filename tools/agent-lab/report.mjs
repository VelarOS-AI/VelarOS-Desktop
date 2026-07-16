// 从跑批结果聚合 markdown 报告：逐场景通过/失败/异常、工具覆盖矩阵、上下文指标、问题清单。
// 纯函数：只吃 results（已含 assertions + 从磁盘产物抽取的 metrics），报告可离线重生成。

function statusMark(status) {
  return status === 'pass' ? '✅' : status === 'error' ? '💥' : '❌'
}

export function renderReport(runId, results) {
  const lines = []
  const pass = results.filter((r) => r.status === 'pass').length
  const fail = results.filter((r) => r.status === 'fail').length
  const err = results.filter((r) => r.status === 'error').length

  lines.push(`# agent-lab 测试报告 · ${runId}`)
  lines.push('')
  lines.push(`总计 **${results.length}** 场景：✅ ${pass} 通过 · ❌ ${fail} 失败 · 💥 ${err} 异常`)
  lines.push('')

  // 逐场景结果
  lines.push('## 场景结果')
  lines.push('')
  lines.push('| 场景 | 空间 | 状态 | 耗时 | 失败断言 |')
  lines.push('|---|---|---|---|---|')
  for (const r of results) {
    const failed = (r.assertions ?? []).filter((a) => !a.ok)
    const failCell = failed.length ? failed.map((f) => f.name).join('；') : (r.error ? '(异常)' : '—')
    lines.push(
      `| ${r.id} | ${r.space} | ${statusMark(r.status)} ${r.status} | ${Math.round((r.durationMs ?? 0) / 1000)}s | ${failCell} |`
    )
  }
  lines.push('')

  // 工具覆盖矩阵（从各场景 metrics.toolsUsed 汇总）
  const toolSet = new Set()
  for (const r of results) for (const t of r.metrics?.toolsUsed ?? []) toolSet.add(t)
  if (toolSet.size) {
    lines.push('## 工具覆盖')
    lines.push('')
    lines.push(`本批共触达 **${toolSet.size}** 个工具：`)
    lines.push('')
    lines.push([...toolSet].sort().map((t) => `\`${t}\``).join(' · '))
    lines.push('')
  }

  // 上下文指标
  const withCtx = results.filter((r) => r.metrics?.context)
  if (withCtx.length) {
    lines.push('## 上下文指标（末轮）')
    lines.push('')
    lines.push('| 场景 | 轮数 | 系统提示词字符 | 段数(用/跳) | 允许工具 | 控制面账本 | 裁剪/句柄 | 记忆召回 | probe |')
    lines.push('|---|---|---|---|---|---|---|---|---|')
    for (const r of withCtx) {
      const c = r.metrics.context
      lines.push(
        `| ${r.id} | ${c.turnCount} | ${c.systemPromptChars ?? '—'} | ${c.promptSegmentCount ?? '—'}/${c.skippedSegmentCount ?? '—'} | ${c.allowedToolCount ?? '—'} | ${c.controlPlaneLedgerEntries ?? '—'} | ${c.trimmedOrHandledCount ?? '—'} | ${c.recalledMemoryCount ?? '—'} | ${r.metrics.probeCalls ?? '—'} |`
      )
    }
    lines.push('')
  }

  // 问题清单（失败/异常的细节）
  const problems = results.filter((r) => r.status !== 'pass')
  if (problems.length) {
    lines.push('## 问题清单')
    lines.push('')
    for (const r of problems) {
      lines.push(`### ${statusMark(r.status)} ${r.id}`)
      if (r.error) lines.push(`\`\`\`\n${  r.error.split('\n').slice(0, 6).join('\n')  }\n\`\`\``)
      for (const a of (r.assertions ?? []).filter((x) => !x.ok)) {
        lines.push(`- ✗ **${a.name}**${a.detail ? ` — ${a.detail}` : ''}`)
      }
      lines.push(`- 归档：\`runs/${runId}/${r.id}/\`（transcript.json / debug-full.json / events.json）`)
      lines.push('')
    }
  }

  lines.push('---')
  lines.push('')
  lines.push('每个场景的完整上下文（系统提示词逐段、全量消息、控制面账本）在 `debug-full.json`；')
  lines.push('上下文丢失后从该目录即可完整复原本次测试。')
  return lines.join('\n')
}
