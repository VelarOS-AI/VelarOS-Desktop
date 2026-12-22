// 按记忆归属、提供方、连接和页码隔离回执；删除始终使用原始条目引用。
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { MemoryProviderId, MemoryRecord, MemoryRemoveRequest } from '@velaros/ipc'

import { Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { Result } from '@velaros-ai/velaros/core/result'

import { useAppConfig } from '@/hooks/app/provider/AppConfigProvider'
import { rendererIpc } from '@/ipc'

interface MemoryListSnapshot {
  records: readonly MemoryRecord[]
  nextPage: Nullable<number>
  loading: boolean
  skipped: boolean
  error: Nullable<AppError>
}

interface MemoryListOwner {
  request: symbol
  personId: Nullable<string>
  provider: MemoryProviderId
  page: number
  source: Nullable<string>
}

const MemoryPageSize = 20
const log = Log.tag('memory-entries')
const EmptySnapshot: MemoryListSnapshot = {
  records: [],
  nextPage: null,
  loading: false,
  skipped: false,
  error: null,
}

export function useMemoryEntries(personId: Nullable<string>) {
  const memoryConfig = useAppConfig().memory
  const config = memoryConfig.config
  const [snapshot, setSnapshot] = useState<MemoryListSnapshot>(EmptySnapshot)
  const currentOwner = useRef<Nullable<MemoryListOwner>>(null)
  const provider = (personId === null ? config?.userProvider : config?.provider) ?? 'local'
  const apiKey = provider === 'mem0' ? (config?.mem0.apiKey ?? '') : ''
  // 分页和读取共同使用同一归属引用，切换来源后直接从第一页读取。
  // @arch-guard:suspend code-style/prefer-meaningful-use-memo 理由：分页和读取 effect 使用相同的引用身份。
  const scope = useMemo(() => ({ personId, provider, apiKey }), [personId, provider, apiKey])
  const [pagination, setPagination] = useState({ scope, page: 1 })
  const page = pagination.scope === scope ? pagination.page : 1
  const configReady = config !== null

  const refresh = useCallback(async (): Promise<void> => {
    const owner = currentOwner.current
    if (!owner) return
    const request = Symbol('memory-list')
    owner.request = request
    setSnapshot((current) => ({ ...current, loading: true, skipped: false, error: null }))
    try {
      const result = Result.unwrap(
        await rendererIpc.settings.listMemoryEntries({
          personId: owner.personId,
          page: owner.page,
          pageSize: MemoryPageSize,
        })
      )
      if (currentOwner.current !== owner || owner.request !== request) return
      const skipped = result.status === 'skipped' || result.provider !== owner.provider
      owner.source = skipped ? null : result.source
      setSnapshot({
        records: skipped ? [] : result.records,
        nextPage: skipped ? null : (result.nextPage ?? null),
        loading: false,
        skipped,
        error: null,
      })
    } catch (error) {
      log.caught('Failed to load memory entries', error)
      if (currentOwner.current !== owner || owner.request !== request) return
      setSnapshot((current) => ({ ...current, loading: false, error: AppError.from(error, 'IPC') }))
    }
  }, [])

  useLayoutEffect(() => {
    setPagination((current) => (current.scope === scope ? current : { scope, page: 1 }))
    if (!configReady) {
      currentOwner.current = null
      setSnapshot(EmptySnapshot)
      return
    }
    const owner: MemoryListOwner = {
      request: Symbol('memory-list-context'),
      personId: scope.personId,
      provider: scope.provider,
      page,
      source: null,
    }
    currentOwner.current = owner
    setSnapshot({ ...EmptySnapshot, loading: true })
    void refresh()
    return () => {
      if (currentOwner.current === owner) currentOwner.current = null
    }
  }, [scope, page, configReady, refresh])

  const remove = useCallback(
    async (request: MemoryRemoveRequest): Promise<'removed' | 'not-saved' | 'unknown'> => {
      const owner = currentOwner.current
      const visibleOwner =
        owner && owner.personId === request.personId && owner.source === request.source
          ? owner
          : null
      try {
        // 确认框捕获原始目标，不从当前配置重建 source 或 id。
        const receipt = Result.unwrap(await rendererIpc.settings.removeMemoryEntry(request))
        const removed =
          receipt.status === 'completed' &&
          receipt.removed === true &&
          receipt.source === request.source &&
          receipt.references.some(
            (reference) =>
              reference.source === request.source &&
              reference.id === request.id &&
              reference.revision === request.revision
          )
        if (!removed)
          return receipt.status === 'not-saved' ||
            receipt.status === 'failed' ||
            receipt.status === 'completed'
            ? 'not-saved'
            : 'unknown'
        if (visibleOwner && currentOwner.current === visibleOwner) {
          // 已确认删除的记录不能被此前发出的读取重新放回界面。
          visibleOwner.request = Symbol('memory-entry-removed')
          setSnapshot((current) => ({
            ...current,
            records: current.records.filter(
              (entry) =>
                entry.reference.source !== request.source ||
                entry.reference.id !== request.id ||
                entry.reference.revision !== request.revision
            ),
          }))
          void refresh()
        }
        return 'removed'
      } catch (error) {
        log.caught('Failed to remove memory entry', error, {
          personId: request.personId,
          id: request.id,
        })
        return 'unknown'
      }
    },
    [refresh]
  )

  return {
    ...snapshot,
    configStatus: memoryConfig,
    provider,
    page,
    setPage: (page: number) => setPagination({ scope, page }),
    refresh,
    remove,
  }
}
