// 从归档产物里抽取可断言/可统计的信号：工具覆盖、上下文指标（裁剪/召回/句柄）、提示词段。
// 场景断言与报告都用这些纯函数，保证「同一份磁盘产物→同一份结论」。

/** 从 transcript.data.messages 抽取本会话调用过的工具名（去重，保序）。 */
export function toolsUsed(transcript) {
  const names = []
  for (const message of transcript?.messages ?? []) {
    for (const block of message?.blocks ?? []) {
      if (block?.tool) names.push(block.tool)
    }
  }
  return [...new Set(names)]
}

/** 最后一条 assistant 文本（模型给用户的最终答复）。 */
export function finalText(transcript) {
  const messages = transcript?.messages ?? []
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i]
    if (m?.role !== 'assistant') continue
    const texts = (m.blocks ?? []).filter((b) => b?.kind === 'text').map((b) => b.text)
    if (texts.length) return texts.join('\n')
  }
  return ''
}

/** debug(full) 里最后一轮的完整上下文指标（用于上下文优化量化）。 */
export function contextMetrics(debug) {
  const turns = debug?.turns ?? []
  const last = turns[turns.length - 1]
  if (!last) return { turnCount: 0 }

  const segments = last.promptSegments ?? []
  const skipped = last.skippedPromptSegments ?? []
  const ledger = last.controlPlaneLedger ?? []
  // 控制面账本里的裁剪/句柄化动作（注意力路由把大结果换成 handle/summary/reference）。
  const trimmedActions = ledger.filter((e) =>
    ['handle', 'summarize', 'reference', 'drop', 'summary'].includes(e?.action)
  )
  const recalls = last.recalledMemories ?? []

  return {
    turnCount: turns.length,
    systemPromptChars: last.systemPromptChars,
    promptSegmentCount: segments.length,
    skippedSegmentCount: skipped.length,
    allowedToolCount: (last.allowedTools ?? []).length,
    enabledToolCategories: last.enabledToolCategories ?? [],
    controlPlaneLedgerEntries: ledger.length,
    trimmedOrHandledCount: trimmedActions.length,
    recalledMemoryCount: recalls.length,
  }
}

/** 统计模型在「首个实质动作」前的探测型工具调用数（对齐 probe 指标）。 */
const ProbeTools = new Set([
  'workspace_roots',
  'list_files',
  'browser_get_page_state',
  'browser_list_page_targets',
  'tool_map',
])
const SubstantiveTools = new Set([
  'ws_read',
  'ws_edit',
  'run_command',
  'bash',
  'write',
  'browser_inspect_page',
  'browser_act',
  'enter_browser_site',
  'read_background_job_output',
])

export function probeCallsBeforeFirstAction(transcript) {
  let probes = 0
  for (const message of transcript?.messages ?? []) {
    for (const block of message?.blocks ?? []) {
      if (!block?.tool) continue
      if (SubstantiveTools.has(block.tool)) return probes
      if (ProbeTools.has(block.tool)) probes += 1
    }
  }
  return probes
}

/** 断言辅助：返回 {name, ok, detail}。 */
export function check(name, ok, detail = '') {
  return { name, ok: !!ok, detail: String(detail) }
}
