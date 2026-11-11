// 人员记忆设置按提供方、连接、人员和页码隔离异步响应，不自动重发失败操作。
import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import type {
  PersonMemoryProviderId,
  PersonMemoryRecord,
  PersonMemoryRemoveRequest,
  SystemMemoryConfig,
} from '@velaros/ipc'

import { isPresent, Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { Result } from '@velaros-ai/velaros/core/result'

import { usePeople } from '@/features/people/usePeople'
import { useAppConfig } from '@/hooks/app/provider/AppConfigProvider'
import { rendererIpc } from '@/ipc'
import { useCloudAccount } from '@/runtime/account/CloudAccountContext'

interface MemoryListSnapshot {
  records: readonly PersonMemoryRecord[]
  total: number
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
const log = Log.tag('memory-settings')
const EmptySnapshot: MemoryListSnapshot = {
  records: [],
  total: 0,
  nextPage: null,
  loading: false,
  skipped: false,
  error: null,
}

export function useMemorySettings() {
  const { state: account } = useCloudAccount()
  const memoryConfig = useAppConfig().memory
  const { config, setConfig } = memoryConfig
  const accountId = account.status === 'ready' ? account.snapshot.account.id : null
  const people = usePeople(accountId)
  const [selectedPersonId, setSelectedPersonId] = useState<Nullable<string>>(null)
  const [page, setPage] = useState(1)
  const [accountRevision, setAccountRevision] = useState(0)
  const [snapshot, setSnapshot] = useState<MemoryListSnapshot>(EmptySnapshot)
  const currentOwner = useRef<Nullable<MemoryListOwner>>(null)
  const accountOwner = useRef(accountId)
  const persons = people.catalog?.people ?? []
  const person =
    persons.find((candidate) => candidate.id === selectedPersonId) ?? persons[0] ?? null
  const personId = person?.id ?? null
  const provider = config?.provider ?? 'local'
  const apiKey = config?.mem0.apiKey ?? ''
  const configReady = isPresent(config)

  const refreshEntries = useCallback(async (): Promise<void> => {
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
        total: skipped ? 0 : (result.total ?? result.records.length),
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
      setSelectedPersonId(null)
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
    if (!configReady || !personId) {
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
    void refreshEntries()
    return () => {
      if (currentOwner.current === owner) currentOwner.current = null
    }
  }, [personId, provider, apiKey, page, accountRevision, configReady, refreshEntries])

  const refresh = useCallback(async (): Promise<void> => {
    if (people.error || !people.catalog) {
      const owner = currentOwner.current
      await people.refresh()
      // 新目录改变选中人员时由对应上下文自行读取，避免再重复加载一页。
      if (owner && currentOwner.current === owner) await refreshEntries()
      return
    }
    await refreshEntries()
  }, [people.error, people.catalog, people.refresh, refreshEntries])

  const selectPerson = useCallback((id: string): void => {
    setSelectedPersonId(id)
    setPage(1)
  }, [])

  const updateConfig = useCallback(
    async (patch: Partial<SystemMemoryConfig>): Promise<boolean> => {
      try {
        Result.unwrap(await setConfig(patch))
        return true
      } catch (error) {
        // 配置域自身保留读写错误；此处不发布未经 Main 确认的配置。
        log.caught('Failed to update person memory configuration', error)
        return false
      }
    },
    [setConfig]
  )

  const remove = useCallback(
    async (request: PersonMemoryRemoveRequest): Promise<'removed' | 'not-saved' | 'unknown'> => {
      const owner = currentOwner.current
      const visibleOwner =
        owner && owner.personId === request.personId && owner.source === request.source
          ? owner
          : null
      try {
        // request 是确认框捕获的原始目标，不能从当前配置重建 source 或 id。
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
          // 确认删除后废弃先前读取，刷新失败也不能使已删条目重新出现。
          visibleOwner.request = Symbol('person-memory-removed')
          setSnapshot((current) => ({
            ...current,
            records: current.records.filter(
              (entry) =>
                entry.reference.source !== request.source || entry.reference.id !== request.id
            ),
            total: Math.max(0, current.total - 1),
          }))
          void refreshEntries()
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
    [refreshEntries]
  )

  return {
    ...snapshot,
    error: snapshot.error ?? people.error,
    loading: snapshot.loading || people.loading,
    persons,
    person,
    personId,
    accountRevision,
    provider,
    apiKey,
    enabled: config?.enabled ?? false,
    configStatus: memoryConfig,
    page,
    setPage,
    selectPerson,
    refresh,
    remove,
    setEnabled: (enabled: boolean): void => {
      void updateConfig({ enabled })
    },
    setProvider: (next: PersonMemoryProviderId): void => {
      void updateConfig({ provider: next })
    },
    saveApiKey: (value: string): Promise<boolean> =>
      updateConfig({ mem0: { apiKey: value.trim() } }),
  }
}
