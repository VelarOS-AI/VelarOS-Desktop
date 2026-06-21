import type { WorkspaceEnvelope, WorkspaceEnvelopePriority } from './types'

interface WorkspaceMailboxEntry {
  envelope: WorkspaceEnvelope
  enqueuedAt: number
  sequence: number
}

const WorkspaceEnvelopePriorityRank: Record<WorkspaceEnvelopePriority, number> = {
  interrupt: 0,
  high: 1,
  normal: 2,
  background: 3,
}

function compareMailboxEntries(left: WorkspaceMailboxEntry, right: WorkspaceMailboxEntry): number {
  const priorityDelta =
    WorkspaceEnvelopePriorityRank[left.envelope.priority] -
    WorkspaceEnvelopePriorityRank[right.envelope.priority]
  if (priorityDelta !== 0) return priorityDelta
  if (left.enqueuedAt !== right.enqueuedAt) return left.enqueuedAt - right.enqueuedAt
  return left.sequence - right.sequence
}

class PriorityMailbox {
  private readonly entries: WorkspaceMailboxEntry[] = []
  private nextSequence = 0

  public enqueue(envelope: WorkspaceEnvelope, enqueuedAt = Date.now()): WorkspaceMailboxEntry {
    const entry = {
      envelope,
      enqueuedAt,
      sequence: this.nextSequence,
    }
    this.nextSequence += 1
    this.entries.push(entry)
    return entry
  }

  public depth(instanceId?: string): number {
    return this.list(instanceId).length
  }

  public list(instanceId?: string): WorkspaceMailboxEntry[] {
    return this.entries
      .filter((entry) => !instanceId || entry.envelope.toInstanceId === instanceId)
      .toSorted(compareMailboxEntries)
  }

  public peek(instanceId: string): Nullable<WorkspaceMailboxEntry> {
    return toNullable(this.list(instanceId)[0])
  }

  public dequeue(instanceId: string): Nullable<WorkspaceMailboxEntry> {
    const next = this.peek(instanceId)
    if (!next) return null
    return this.remove(next.envelope.envelopeId)
  }

  public drain(instanceId: string): WorkspaceMailboxEntry[] {
    const drained = this.list(instanceId)
    const drainedIds = new Set(drained.map((entry) => entry.envelope.envelopeId))
    for (let index = this.entries.length - 1; index >= 0; index -= 1) {
      if (drainedIds.has(this.entries[index]!.envelope.envelopeId)) {
        this.entries.splice(index, 1)
      }
    }
    return drained
  }

  public remove(envelopeId: string): Nullable<WorkspaceMailboxEntry> {
    const index = this.entries.findIndex((entry) => entry.envelope.envelopeId === envelopeId)
    if (index < 0) return null
    const [entry] = this.entries.splice(index, 1)
    return toNullable(entry)
  }
}

export { PriorityMailbox }
export type { WorkspaceMailboxEntry }
