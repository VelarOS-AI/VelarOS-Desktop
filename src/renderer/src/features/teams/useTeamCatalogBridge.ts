// 应用级目录订阅保证团队在页面关闭期间创建的会话仍可进入原恢复链。
import { useEffect, useRef } from 'react'
import { useMemoizedFn } from 'ahooks'

import { queuedComposerDraftStore } from '@/hooks/chat/composer/QueuedComposerDraftStore'
import { discardComposerDraft } from '@/hooks/chat/composer/useChatComposerDraftState'
import {
  chatStore,
  discardTeamSessionProjections,
  setChatDiskSessionHydrated,
} from '@/hooks/chat/runtime/models/chatStore'
import { chatStreamingStore } from '@/hooks/chat/runtime/models/chatStreamingStore'
import { rendererIpc } from '@/ipc'
import { useCloudAccount } from '@/runtime/account/CloudAccountContext'

import {
  ensureTeamSessionsInChatStore,
  refreshTeamCatalog,
  resetTeamCatalog,
  teamCatalogStore,
} from './teamCatalogStore'

export function useTeamCatalogBridge(discardSessionStreamState: (sessionId: string) => void): void {
  const { state } = useCloudAccount()
  const accountId = state.status === 'ready' ? state.snapshot.account.id : null
  const accountOwner = useRef(accountId)
  const invalidate = useMemoizedFn((): void => {
    setChatDiskSessionHydrated(false)
    resetTeamCatalog()
    const ids = discardTeamSessionProjections()
    for (const id of ids) {
      discardSessionStreamState(id)
      chatStreamingStore.streamConsumers.delete(id)
      chatStreamingStore.ingressOrders.delete(id)
      chatStreamingStore.projectionCheckpoints.delete(id)
      queuedComposerDraftStore.discardScope(id)
      discardComposerDraft(id)
    }
  })
  useEffect(() => {
    if (accountOwner.current === accountId) return
    invalidate()
    accountOwner.current = accountId
  }, [accountId, invalidate])
  useEffect(() => {
    let refreshing = false
    let changed = false
    let active = true
    const refresh = (): void => {
      if (!accountId || accountOwner.current !== accountId || !active) return
      changed = true
      if (refreshing) return
      changed = false
      refreshing = true
      const settled = (): void => {
        refreshing = false
        if (active && changed) refresh()
      }
      // 读取所有者已记录并发布错误，桥只结算本批通知及读取期间的新变更。
      void refreshTeamCatalog().then(settled, settled)
    }
    const reset = (snapshot: { account: { id: string } }): void => {
      if (accountOwner.current === snapshot.account.id) return
      invalidate()
      accountOwner.current = snapshot.account.id
      if (accountId === snapshot.account.id) refresh()
    }
    const unsubscribeChanged = rendererIpc.teams.onChanged(refresh)
    const unsubscribeAccount = rendererIpc.app.account.onCloudAccountSnapshotChanged(reset)
    const unsubscribeInvalidated = rendererIpc.app.account.onCloudAccountSessionInvalidated(() => {
      accountOwner.current = null
      invalidate()
    })
    const unsubscribeHydration = chatStore.subscribe((current, previous) => {
      if (!accountId || !current.diskSessionHydrated || previous.diskSessionHydrated) return
      const catalog = teamCatalogStore.getState().catalog
      if (catalog) ensureTeamSessionsInChatStore(catalog)
    })
    refresh()
    return () => {
      active = false
      unsubscribeChanged()
      unsubscribeAccount()
      unsubscribeInvalidated()
      unsubscribeHydration()
    }
  }, [accountId, invalidate])
}
