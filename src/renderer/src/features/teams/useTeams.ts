// 用户组织操作共享并发与账号归属检查，任务事实以服务回执为准。
import { useEffect, useRef, useState } from 'react'
import type { Team } from '@velaros/ipc'
import { useStore } from 'zustand'

import { Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'

import { useCloudAccount } from '@/runtime/account/CloudAccountContext'

import { publishTeamSnapshot, refreshTeamCatalog, teamCatalogStore } from './teamCatalogStore'

interface TeamsModel extends ReturnType<typeof teamCatalogStore.getState> {
  busy: boolean
  failure: Nullable<AppError>
  run(operation: () => Promise<Team>): Promise<Nullable<Team>>
  refresh(): void
}

export function useTeams(): TeamsModel {
  const { state } = useCloudAccount()
  const isAccountReady = state.status === 'ready'
  const snapshot = useStore(teamCatalogStore)
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<Nullable<AppError>>(null)
  const pending = useRef(false)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  useEffect(() => {
    setFailure(null)
    setBusy(false)
    pending.current = false
  }, [snapshot.epoch])

  const run = async (operation: () => Promise<Team>): Promise<Nullable<Team>> => {
    if (!isAccountReady || pending.current) return null
    const epoch = teamCatalogStore.getState().epoch
    pending.current = true
    setBusy(true)
    setFailure(null)
    try {
      const team = await operation()
      if (!mounted.current || epoch !== teamCatalogStore.getState().epoch) return null
      publishTeamSnapshot(team)
      return team
    } catch (error) {
      Log.tag('Teams').caught('团队操作失败', error)
      if (mounted.current && epoch === teamCatalogStore.getState().epoch)
        setFailure(AppError.from(error, 'IPC'))
      return null
    } finally {
      if (mounted.current && epoch === teamCatalogStore.getState().epoch) {
        pending.current = false
        setBusy(false)
      }
    }
  }

  const refresh = (): void => {
    if (!isAccountReady) return
    const epoch = teamCatalogStore.getState().epoch
    const settled = (): void => {
      if (mounted.current && epoch === teamCatalogStore.getState().epoch) setFailure(null)
    }
    // 目录错误由读取所有者发布；刷新同时清除先前的组织操作错误。
    void refreshTeamCatalog().then(settled, settled)
  }
  return {
    ...snapshot,
    catalog: isAccountReady ? snapshot.catalog : null,
    busy,
    failure,
    run,
    refresh,
  }
}
