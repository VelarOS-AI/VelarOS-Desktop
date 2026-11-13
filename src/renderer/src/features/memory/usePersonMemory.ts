// 成员记忆按账号、提供方、连接和页码隔离回执；删除始终使用原始条目引用。
import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import type {
  PersonMemoryProviderId,
  PersonMemoryRecord,
  PersonMemoryRemoveRequest,
} from '@velaros/ipc'

import { Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { Result } from '@velaros-ai/velaros/core/result'

import { useAppConfig } from '@/hooks/app/provider/AppConfigProvider'
import { rendererIpc } from '@/ipc'
import { useCloudAccount } from '@/runtime/account/CloudAccountContext'

interface MemoryListSnapshot {
  records: readonly PersonMemoryRecord[]
  nextPage: Nullable<number>
  loading: boolean
  skipped: boolean
  error: Nullable<AppError>
}

interface MemoryListOwner {
  request: symbol
  personId: string
  provider: PersonMemoryProviderId
  page: number
  source: Nullable<string>
}

const MemoryPageSize = 20
const log = Log.tag('person-memory')
const EmptySnapshot: MemoryListSnapshot = {
  records: [],
  nextPage: null,
  loading: false,
  skipped: false,
  error: null,
}

export function usePersonMemory(personId: string) {
  const { state: account } = useCloudAccount()
  const memoryConfig = useAppConfig().memory
  const config = memoryConfig.config
  const accountId = account.status === 'ready' ? account.snapshot.account.id : null
  const [page, setPage] = useState(1)
  const [accountRevision, setAccountRevision] = useState(0)
  const [snapshot, setSnapshot] = useState<MemoryListSnapshot>(EmptySnapshot)
  const currentOwner = useRef<Nullable<MemoryListOwner>>(null)
  const accountOwner = useRef(accountId)
  const provider = config?.provider ?? 'local'
  const apiKey = config?.mem0.apiKey ?? ''
  const configReady = config !== null

  const refresh = useCallback(async (): Promise<void> => {
    const owner = currentOwner.current
    if (!owner) return
    const request = Symbol('person-memory-list')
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
      log.caught('Failed to load person memory', error)
      if (currentOwner.current !== owner || owner.request !== request) return
      setSnapshot((current) => ({ ...current, loading: false, error: AppError.from(error, 'IPC') }))
    }
  }, [])

  useLayoutEffect(() => {
    const reset = (): void => {
      currentOwner.current = null
      setPage(1)
      setSnapshot(EmptySnapshot)
      setAccountRevision((revision) => revision + 1)
    }
    const adoptAccount = (nextId: Nullable<string>): void => {
      if (accountOwner.current === nextId) return
      accountOwner.current = nextId
      reset()
    }
    adoptAccount(accountId)
    const unsubscribeAccount = rendererIpc.app.account.onCloudAccountSnapshotChanged((next) =>
      adoptAccount(next.account.id)
    )
    const unsubscribeInvalidated = rendererIpc.app.account.onCloudAccountSessionInvalidated(() => {
      accountOwner.current = null
      reset()
    })
    return () => {
      currentOwner.current = null
      unsubscribeAccount()
      unsubscribeInvalidated()
    }
  }, [accountId])

  useLayoutEffect(() => {
    if (!configReady || !accountId || accountOwner.current !== accountId) {
      currentOwner.current = null
      setSnapshot(EmptySnapshot)
      return
    }
    const owner: MemoryListOwner = {
      request: Symbol('person-memory-context'),
      personId,
      provider,
      page,
      source: null,
    }
    currentOwner.current = owner
    setSnapshot({ ...EmptySnapshot, loading: true })
    void refresh()
    return () => {
      if (currentOwner.current === owner) currentOwner.current = null
    }
  }, [personId, provider, apiKey, page, accountId, accountRevision, configReady, refresh])

  const remove = useCallback(
    async (request: PersonMemoryRemoveRequest): Promise<'removed' | 'not-saved' | 'unknown'> => {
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
            (reference) => reference.source === request.source && reference.id === request.id
          )
        if (!removed)
          return receipt.status === 'not-saved' ||
            receipt.status === 'failed' ||
            receipt.status === 'completed'
            ? 'not-saved'
            : 'unknown'
        if (visibleOwner && currentOwner.current === visibleOwner) {
          // 已确认删除的记录不能被此前发出的读取重新放回界面。
          visibleOwner.request = Symbol('person-memory-removed')
          setSnapshot((current) => ({
            ...current,
            records: current.records.filter(
              (entry) =>
                entry.reference.source !== request.source || entry.reference.id !== request.id
            ),
          }))
          void refresh()
        }
        return 'removed'
      } catch (error) {
        log.caught('Failed to remove person memory', error, {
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
    accountRevision,
    page,
    setPage,
    refresh,
    remove,
  }
}
