// 从归档产物里抽取可断言/可统计的信号。
// 电池断言用这些纯函数，保证「同一份磁盘产物→同一份结论」。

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

/**
 * 标识当前最后一条 assistant 消息的内容版本。
 *
 * 旅程发出下一轮任务前记录该标识，等待阶段必须看到标识变化，才能证明新一轮真的产出了
 * assistant 内容。只看 runtime.running 会在 AgentRunner 尚未起跑、或多次模型调用的短暂空档
 * 中误判 idle，进而把上一轮答案当成本轮答案。
 */
export function assistantTranscriptMarker(transcript) {
  const assistants = (transcript?.messages ?? []).filter((message) => message?.role === 'assistant')
  const last = assistants.at(-1)
  if (!last) return 'assistant:0'
  const source = JSON.stringify(last.blocks ?? [])
  let hash = 2166136261
  for (let index = 0; index < source.length; index += 1) {
    hash ^= source.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return `assistant:${assistants.length}:${last.timestamp ?? ''}:${(hash >>> 0).toString(16)}`
}

const ToolFailurePattern = /isError|tool_execution_failed|VALIDATION|schema_validation_failed/

/**
 * get_debug.turns 是同一次执行的逐代累积快照，不是可相加的独立聊天轮次。
 * 健康统计只读最后一张快照，避免把同一个 tool-call / tool-result 重复计算多次。
 */
export function latestDebugToolSnapshot(debugData) {
  const latest = (debugData?.turns ?? []).at(-1)
  const firedTools = []
  const failures = []
  for (const message of latest?.messages ?? []) {
    if (!Array.isArray(message?.content)) continue
    for (const part of message.content) {
      if (part?.type === 'tool-call') firedTools.push(part.toolName)
      if (part?.type !== 'tool-result') continue
      const serialized = JSON.stringify(part.output ?? '').slice(0, 400)
      if (ToolFailurePattern.test(serialized)) {
        failures.push({ tool: part.toolName, sample: serialized.slice(0, 200) })
      }
    }
  }
  return { firedTools, failures }
}

function suffixAfterBaseline(current, baseline) {
  const baselineValues = baseline ?? []
  const prefixMatches =
    current.length >= baselineValues.length && baselineValues.every((value, index) => value === current[index])
  return prefixMatches ? current.slice(baselineValues.length) : current
}

/** 计算两张累积 debug 快照之间真正属于新一轮的工具增量。 */
export function diffDebugToolSnapshots(before, after) {
  const firedTools = suffixAfterBaseline(after.firedTools, before?.firedTools)
  const beforeFailures = (before?.failures ?? []).map((failure) => `${failure.tool}:${failure.sample}`)
  const afterFailures = after.failures.map((failure) => `${failure.tool}:${failure.sample}`)
  const newFailureKeys = suffixAfterBaseline(afterFailures, beforeFailures)
  const failures = after.failures.slice(afterFailures.length - newFailureKeys.length)
  return { firedTools, failures }
}
