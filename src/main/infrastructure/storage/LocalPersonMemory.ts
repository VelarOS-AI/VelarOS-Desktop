// 人员本地记忆只适配现有 Markdown 库，保留原子写与文件并发保护。
import { randomUUID } from 'node:crypto'

import type {
  PersonMemoryInput,
  PersonMemoryPage,
  PersonMemoryPageRequest,
  PersonMemoryRecord,
  PersonMemoryReference,
  PersonMemoryWriteReceipt,
} from '@velaros/ipc'

import { createMemoryStore, type MemoryScopePort } from '@velaros-ai/velaros/memory'
import type { MemoryEntry } from '@velaros-ai/velaros/memory/contracts'

import {
  assertPersonMemoryReference,
  PersonMemoryInputSchema,
  personMemoryNamespace,
  PersonMemoryPageSchema,
  PersonMemoryQuerySchema,
  personMemorySource,
} from '../../domain/rules/PersonMemoryRules'
import type { PersonMemoryAdapter, PersonMemoryOwner } from '../../domain/types/PersonMemoryTypes'

export class LocalPersonMemory implements PersonMemoryAdapter {
  public readonly provider = 'local'
  public readonly source: string
  private readonly scope: MemoryScopePort

  public constructor(options: { root: string; owner: PersonMemoryOwner }) {
    const namespace = personMemoryNamespace(options.owner)
    this.source = personMemorySource(this.provider, namespace, options.root)
    this.scope = createMemoryStore({ root: options.root }).scope(namespace)
  }

  public async recall(query: string, signal?: AbortSignal): Promise<readonly PersonMemoryRecord[]> {
    const text = PersonMemoryQuerySchema.parse(query).toLocaleLowerCase()
    const entries = await this.scope.list(signal)
    return entries
      .filter((entry) =>
        [entry.title, entry.description, entry.content, ...entry.tags]
          .join('\n')
          .toLocaleLowerCase()
          .includes(text)
      )
      .slice(0, 20)
      .map((entry) => this.record(entry))
  }

  public async list(
    request: PersonMemoryPageRequest = {},
    signal?: AbortSignal
  ): Promise<PersonMemoryPage> {
    const { page, pageSize } = PersonMemoryPageSchema.parse(request)
    const entries = await this.scope.list(signal)
    const start = (page - 1) * pageSize
    return {
      records: entries.slice(start, start + pageSize).map((entry) => this.record(entry)),
      total: entries.length,
      nextPage: start + pageSize < entries.length ? page + 1 : null,
    }
  }

  public async remember(
    input: PersonMemoryInput,
    signal?: AbortSignal
  ): Promise<PersonMemoryWriteReceipt> {
    const entry = PersonMemoryInputSchema.parse(input)
    const result = await this.scope.save(
      {
        id: randomUUID(),
        type: entry.type,
        title: entry.title ?? entry.content.split(/\r?\n/, 1)[0]!.slice(0, 100),
        description: entry.description || entry.content.replace(/\s+/gu, ' ').slice(0, 200),
        tags: entry.tags,
        content: entry.content,
        expectedRevision: null,
      },
      signal
    )
    return {
      provider: this.provider,
      source: this.source,
      status: 'completed',
      references: [{ source: this.source, id: result.id }],
    }
  }

  public async remove(
    reference: PersonMemoryReference,
    signal?: AbortSignal
  ): Promise<PersonMemoryWriteReceipt> {
    const { id } = assertPersonMemoryReference(reference, this.source)
    const result = await this.scope.remove({ id }, signal)
    return {
      provider: this.provider,
      source: this.source,
      status: 'completed',
      references: [{ source: this.source, id }],
      removed: result.removed,
    }
  }

  private record(entry: MemoryEntry): PersonMemoryRecord {
    const { type, title, description, tags, content, updatedAt } = entry
    return {
      reference: { source: this.source, id: entry.id },
      type,
      title,
      description,
      tags,
      content,
      updatedAt,
    }
  }
}
