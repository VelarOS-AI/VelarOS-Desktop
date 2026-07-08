/**
 * 邀请码准入门。第一版软门槛：未激活时挡在整个 App 前面，激活后本地记住，之后离线放行。
 * 校验逻辑见 ./inviteLicense（Ed25519 离线验签）。
 */
import { type FormEvent, type ReactElement, type ReactNode, useEffect, useState } from 'react'

import { Button } from '@velaros/ui/primitives/buttons/Button'
import { Input } from '@velaros/ui/primitives/forms/Input'

import {
  type InviteVerifyResult,
  loadStoredInviteCode,
  storeInviteCode,
  verifyInviteCode,
} from './inviteLicense'

import styles from './InviteGate.module.css'

type GateStatus = 'checking' | 'locked' | 'unlocked'

/** 开发模式（npm run dev，非打包产物）直接放行，不需要邀请码。 */
const SKIP_GATE = import.meta.env.DEV

const REASON_TEXT: Record<Exclude<InviteVerifyResult, { ok: true }>['reason'], string> = {
  format: '邀请码格式不正确，请检查是否完整复制。',
  signature: '无效的邀请码。',
  expired: '该邀请码已过期。',
  unsupported: '当前环境无法校验邀请码，请更新到最新版本。',
}

export function InviteGate({ children }: { children: ReactNode }): ReactElement {
  const [status, setStatus] = useState<GateStatus>(SKIP_GATE ? 'unlocked' : 'checking')
  const [code, setCode] = useState('')
  const [error, setError] = useState<Nullable<string>>(null)
  const [submitting, setSubmitting] = useState(false)

  // 启动时用本地已存的邀请码离线复验一次。
  useEffect(() => {
    if (SKIP_GATE) return
    let active = true
    const stored = loadStoredInviteCode()
    if (!stored) {
      setStatus('locked')
      return
    }
    void verifyInviteCode(stored).then((result) => {
      if (!active) return
      setStatus(result.ok ? 'unlocked' : 'locked')
    })
    return () => {
      active = false
    }
  }, [])

  const handleSubmit = (event: FormEvent): void => {
    event.preventDefault()
    if (submitting) return
    setError(null)
    setSubmitting(true)
    void verifyInviteCode(code).then((result) => {
      setSubmitting(false)
      if (result.ok) {
        storeInviteCode(code)
        setStatus('unlocked')
        return
      }
      setError(REASON_TEXT[result.reason])
    })
  }

  if (status === 'unlocked') return <>{children}</>

  // checking 阶段短暂空屏，避免激活框在自动复验前闪一下。
  if (status === 'checking') return <div className={styles.overlay} />

  return (
    <div className={styles.overlay}>
      <div className={styles.card}>
        <div className={styles.header}>
          <div className={styles.title}>输入邀请码</div>
          <div className={styles.subtitle}>
            VelarOS 目前为邀请制内测，请输入你收到的邀请码以继续。
          </div>
        </div>

        <form className={styles.form} onSubmit={handleSubmit}>
          <Input
            className={styles.input}
            value={code}
            onChange={(event) => {
              setCode(event.target.value)
              if (error) setError(null)
            }}
            placeholder="粘贴邀请码"
            autoFocus
            spellCheck={false}
            aria-label="邀请码"
          />
          {error ? <div className={styles.error}>{error}</div> : null}
          <Button type="submit" disabled={submitting || code.trim().length === 0}>
            {submitting ? '校验中…' : '激活'}
          </Button>
        </form>

        <div className={styles.footnote}>
          邀请码离线校验，不会上传任何信息。如需邀请码，请联系我们。
        </div>
      </div>
    </div>
  )
}
