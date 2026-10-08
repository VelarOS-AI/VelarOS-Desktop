import { useEffect } from 'react'
import { useMemoizedFn } from 'ahooks'

import { useGlobalMessage } from '@/contexts/GlobalMessageContext'
import { useI18n } from '@/i18n/core/I18nContext'

import { useCloudAccount } from './CloudAccountContext'

/**
 * 设备被移除或登录会话被替换时说明为什么变成了未登录，并给出重新登录的入口。
 *
 * 不说原因的话，用户只会看到账号突然掉线、正在进行的对话被中断，像是应用出了故障。
 */
export function SessionInvalidationNotice(): null {
  const { t } = useI18n()
  const message = useGlobalMessage()
  const { state, requestSignIn } = useCloudAccount()
  const reason = state.status === 'signed-out' ? state.reason : undefined
  const signInAgain = useMemoizedFn((): void => {
    void requestSignIn()
  })

  useEffect(() => {
    if (!reason) return
    const revoked = reason === 'device-revoked'
    message.warning({
      title: t(revoked ? 'account.deviceRevokedTitle' : 'account.sessionReplacedTitle'),
      description: t(
        revoked ? 'account.deviceRevokedDescription' : 'account.sessionReplacedDescription'
      ),
      actionLabel: t('account.signInAgain'),
      onAction: signInAgain,
      duration: 12_000,
    })
  }, [message, reason, signInAgain, t])

  return null
}
