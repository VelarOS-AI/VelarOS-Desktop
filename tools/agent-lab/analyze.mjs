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
