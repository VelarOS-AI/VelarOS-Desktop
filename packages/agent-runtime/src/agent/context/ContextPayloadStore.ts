export interface ContextPayloadRecord {
  sessionId: string
  hash: string
  payloadRef: string
  toolCallId: string
  toolName: string
  serializedResult: string
  chars: number
  createdAt: number
}

export interface ContextPayloadStore {
  findByHash(sessionId: string, hash: string): Promise<ContextPayloadRecord | null>
  put(record: ContextPayloadRecord): Promise<ContextPayloadRecord>
  listForSession(sessionId: string): Promise<ContextPayloadRecord[]>
}

function createStoreKey(sessionId: string, hash: string): string {
  return `${sessionId}:${hash}`
}

export function createContextPayloadRef(sessionId: string, hash: string): string {
  return `ctx-payload:${encodeURIComponent(sessionId)}:${hash}`
}

export class InMemoryContextPayloadStore implements ContextPayloadStore {
  private readonly recordsByKey = new Map<string, ContextPayloadRecord>()

  public async findByHash(sessionId: string, hash: string): Promise<ContextPayloadRecord | null> {
    return this.recordsByKey.get(createStoreKey(sessionId, hash)) ?? null
  }

  public async put(record: ContextPayloadRecord): Promise<ContextPayloadRecord> {
    const key = createStoreKey(record.sessionId, record.hash)
    const existing = this.recordsByKey.get(key)

    if (existing) {
      return existing
    }

    this.recordsByKey.set(key, record)
    return record
  }

  public async listForSession(sessionId: string): Promise<ContextPayloadRecord[]> {
    return Array.from(this.recordsByKey.values()).filter(
      (record) => record.sessionId === sessionId,
    )
  }
}
