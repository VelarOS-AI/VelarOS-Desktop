import type { MemoryRecord } from '@velaros/core/types'

import { getMemoryTaskOrBranchKey, getMemoryWorkspaceRoot } from '@utils/memory/memoryWorkspaceBinding'

import { memoryGraphCategoryLabel, resolveMemoryGraphCategory } from './memoryGraphCategory'

function formatMemoryEvidence(memory: MemoryRecord): string {
  const workspaceRoot = getMemoryWorkspaceRoot(memory)
  const taskKey = getMemoryTaskOrBranchKey(memory)
  const domain = memoryGraphCategoryLabel(resolveMemoryGraphCategory(memory))
  const parts = [
    `Domain: ${domain}`,
    memory.summary ? `Summary: ${memory.summary}` : '',
    memory.content ? `Content: ${memory.content.truncate(480)}` : '',
    memory.tags.length ? `Tags: ${memory.tags.join(', ')}` : '',
    workspaceRoot ? `Workspace: ${workspaceRoot}` : '',
    taskKey ? `Task: ${taskKey}` : '',
    memory.source ? `Source: ${memory.source}` : '',
  ].filter(Boolean)

  return parts.join('; ') || memory.title || 'No detail recorded'
}

function formatRelatedMemory(memory: MemoryRecord): string {
  const domain = memoryGraphCategoryLabel(resolveMemoryGraphCategory(memory))
  return `- [${domain}] ${memory.title}: ${formatMemoryEvidence(memory)}`
}

export function formatSubjectContextMarkdown(params: {
  selectedMemory: MemoryRecord | null
  neighborMemories: MemoryRecord[]
  relatedMemories: MemoryRecord[]
}): string {
  const { selectedMemory, neighborMemories, relatedMemories } = params
  const target = selectedMemory?.title ?? 'Unknown memory'
  const lines = [
    `# Memory Context: ${target}`,
    '',
    selectedMemory
      ? `- Domain: ${memoryGraphCategoryLabel(resolveMemoryGraphCategory(selectedMemory))}`
      : '- Domain: unknown',
    selectedMemory?.summary ? `- Summary: ${selectedMemory.summary}` : '- Summary: none recorded',
    selectedMemory?.chunkCount ? `- Vector chunks: ${selectedMemory.chunkCount}` : '',
    '',
    '## Semantic Neighbors (similarity-linked)',
    neighborMemories.length
      ? neighborMemories.slice(0, 10).map(formatRelatedMemory).join('\n')
      : '- None linked in the current graph',
    '',
    '## Related Memories',
    relatedMemories.length
      ? relatedMemories.slice(0, 10).map(formatRelatedMemory).join('\n')
      : '- None retrieved',
    '',
  ].filter((line) => line !== '')

  return `${lines.join('\n')}\n`
}

export function buildMemoryGraphPrompt(params: {
  note: string
  selectedMemory: MemoryRecord | null
  neighborMemories: MemoryRecord[]
  relatedMemories: MemoryRecord[]
}): string {
  const { note, selectedMemory, neighborMemories, relatedMemories } = params
  const target = selectedMemory?.title ?? 'the selected graph node'
  const context = [
    `Target memory: ${target}`,
    selectedMemory
      ? `Domain: ${memoryGraphCategoryLabel(resolveMemoryGraphCategory(selectedMemory))}`
      : '',
    selectedMemory?.summary ? `Summary: ${selectedMemory.summary}` : '',
    neighborMemories.length
      ? `Similarity neighbors:\n${neighborMemories.slice(0, 8).map(formatRelatedMemory).join('\n')}`
      : 'Similarity neighbors: none linked',
    relatedMemories.length
      ? `Related memories:\n${relatedMemories.slice(0, 8).map(formatRelatedMemory).join('\n')}`
      : 'Related memories: none retrieved',
    note ? `User note: ${note}` : '',
  ].filter(Boolean)

  return [
    'You are VelarOS memory manager, an inline companion for exploring and curating long-term memories.',
    "Respond in the user's language. Keep answers concise, concrete, and grounded in the memory context below.",
    'The graph links memories by vector/text similarity — use neighbor overlap to suggest merges, deduplication, or consolidation.',
    'When the user asks to archive, merge, or rewrite, identify exact memory ids/targets and propose changes before claiming anything was saved.',
    'When two nodes look redundant, propose a merged title/summary and which record should be archived.',
    'Start with one direct, useful conclusion about the selected memory or its neighborhood.',
    'If the user asks to modify memory, identify the exact target, proposed value, and whether evidence is strong. Do not claim a change was saved unless a tool result confirms it.',
    '',
    context.join('\n'),
  ].join('\n')
}
