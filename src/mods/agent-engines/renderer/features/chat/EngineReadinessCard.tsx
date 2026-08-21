import { type ReactElement, useCallback, useEffect, useRef, useState } from 'react'
import { useSessionEngineBinding } from '@mods/agent-engines/renderer/hooks/useSessionEngineBinding'
import {
  DownloadSimpleIcon,
  KeyIcon,
  SpinnerGapIcon,
  WarningCircleIcon,
} from '@phosphor-icons/react'
import type { AppLocale } from '@velaros-ai/agent/protocol'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Popover, PopoverAnchor, PopoverContent } from '@velaros-ai/ui/primitives/overlays/Popover'

import type {
  AgentEngineId,
  AgentEngineLocalizedText,
  AgentEngineProbeReport,
} from '@velaros/ipc'

import type { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import { AgentEngineBrandIcon } from '@components/brand'
import { useSpaceRuntimeAvailability } from '@hooks/workspace/useSpaceRuntimeGates'
import { useI18n } from '@/i18n'
import { rendererIpc } from '@/ipc'

import styles from '@/styles/features/chat/EngineReadinessCard.module.css'

interface EngineReadinessCardProps {
  engineId: AgentEngineId
}

interface EngineReadinessIndicatorProps {
  sessionId: string
  space: WorkspaceSpaceKind
}

/**
 * 引导文案是**引擎声明的多语记录**，这里只按当前界面语言取一格。
 *
 * 判决（第四轮 ⑤）：上一版 descriptor 里写的是成品中文，探针信封原样带到这里渲染，路径上没有
 * 任何 translate——en-US 界面必然出中文。修法是把字段类型从 `string` 改成
 * `AgentEngineLocalizedText`，让 typecheck 当门；renderer 这一侧只剩取一格，**不许**在这里
 * 给「声明缺了某种语言」写兜底：`Record<AppLocale, string>` 是全量的，缺一种在 main 就编译红了。
 */
function localized(locale: AppLocale, text: AgentEngineLocalizedText): string {
  return text[locale]
}

/**
 * 顶栏左上角的引擎可用状态 —— **只有绑了外部引擎的会话才出现**。
 *
 * 绑定与启用门是两件事（见 `useSessionEngineBinding` 的判决），这里两个都读：门关着时引擎跑不
 * 起来，舞台已经归回项目区，顶栏也就不该再挂一条「Codex 已就绪」。
 */
export function EngineReadinessIndicator({
  sessionId,
  space,
}: EngineReadinessIndicatorProps): Nullable<ReactElement> {
  const engineBinding = useSessionEngineBinding(sessionId)
  const isSpaceRunnable = useSpaceRuntimeAvailability(space).available

  if (!engineBinding || !isSpaceRunnable) return null

  return <EngineReadinessCard key={engineBinding.engineId} engineId={engineBinding.engineId} />
}

/**
 * 引擎可用状态 —— **顶栏左上角的一枚小标识**，与右侧按钮同一行。
 *
 * 曾经是聊天列顶上一整块内容（就绪态一条 badge、失败态一张带命令与重试按钮的大卡）。判决：
 * 那块东西每条引擎会话都常驻在对话正上方，占掉的是正文的位置，而它回答的问题只有一个——
 * 「这个引擎现在能不能用」。现在收成顶栏一枚 chip：
 *  - 就绪 / 探测中：只有 chip，点不动（没有要用户做的事）；
 *  - 未就绪：chip 变成按钮，点开才是原来那张卡（安装引导、命令、后续步骤、重试）。
 *
 * 需要用户动手的信息**一个字都没删**，只是从常驻改成按需展开。
 */
export function EngineReadinessCard({ engineId }: EngineReadinessCardProps): ReactElement {
  const { t, locale } = useI18n()
  const [report, setReport] = useState<Nullable<AgentEngineProbeReport>>(null)
  const [loading, setLoading] = useState(true)
  const [detailsOpen, setDetailsOpen] = useState(false)
  /** 代跑登录的三态：没在跑 / 等浏览器授权 / 上一次失败（失败态仍可点，等于重试）。 */
  const [loginState, setLoginState] = useState<'idle' | 'running' | 'failed'>('idle')
  const activeProbeRef = useRef<Nullable<AbortController>>(null)

  const probe = useCallback(async (): Promise<void> => {
    activeProbeRef.current?.abort()
    const controller = new AbortController()
    activeProbeRef.current = controller
    setLoading(true)
    try {
      const result = await rendererIpc.chat.agentEngine.probeAgentEngine(engineId)
      if (controller.signal.aborted) return
      setReport(result.ok ? result.data : null)
    } catch {
      if (controller.signal.aborted) return
      setReport(null)
    } finally {
      if (!controller.signal.aborted) setLoading(false)
    }
  }, [engineId])

  /**
   * 未登录那一档：**直接把 CLI 自己的登录命令跑起来**，它会开浏览器走 OAuth。
   *
   * 判决（2026-08-07）：这里原来点开是一张说明卡——标题 + 一段正文 + 一条要用户照抄进终端的
   * 命令 + 两条后续步骤。用户要的是「点一下就登录」，那些字全是在替一个按钮做解释。命令来自
   * 声明、跑在主进程，凭据全程在 CLI 手里，界面只吃一个结果：登上了没有。
   */
  const login = useCallback(async (): Promise<void> => {
    setLoginState('running')
    try {
      const result = await rendererIpc.chat.agentEngine.loginAgentEngine(engineId)
      if (result.ok) {
        setReport(result.data)
        setLoginState(result.data.ready ? 'idle' : 'failed')
        return
      }
      setLoginState('failed')
    } catch {
      setLoginState('failed')
    }
  }, [engineId])

  useEffect(() => {
    void probe()
    return () => {
      activeProbeRef.current?.abort()
    }
  }, [probe])

  if (loading)
    return (
      <span className={styles.badge} aria-live="polite">
        <SpinnerGapIcon className={styles.spin} size={13} aria-hidden="true" />
        <span>{t('workspace.engineProbeChecking')}</span>
      </span>
    )

  // 就绪态只留引擎名 + 就绪。**不显示工作区路径**——同一个路径侧边栏成员名与 folder 标题
  // 已经各有一份，三处重复，而它对「引擎就绪了吗」这个问题不提供任何信息。
  //
  // 图标画执行体的**真 logo** 而不是一枚绿勾：「就绪」这两个字已经把状态说完了，这一格该回答的
  // 是「谁就绪了」——两个引擎共用一枚勾时，顶栏这行字得读完才知道归谁。
  if (report?.ready)
    return (
      <span className={styles.badge} data-ready="true">
        <AgentEngineBrandIcon engineId={engineId} size={13} />
        <span>{t('workspace.engineReady', { name: report.engineName })}</span>
      </span>
    )

  // 未登录：一枚按钮 = 一次登录。等浏览器授权时转圈，失败就说失败（点它再来一次），
  // **不再有说明面板**——要用户做的事只有「去浏览器点同意」，那件事按钮自己会带他去。
  if (report?.status === 'unauthenticated')
    return (
      <button
        type="button"
        className={styles.badge}
        data-blocked="true"
        disabled={loginState === 'running'}
        title={t(
          loginState === 'failed' ? 'workspace.engineLoginFailedHint' : 'workspace.engineLoginHint',
          { name: report.engineName }
        )}
        onClick={() => void login()}
      >
        {loginState === 'running' ? (
          <SpinnerGapIcon className={styles.spin} size={13} aria-hidden="true" />
        ) : (
          <KeyIcon size={13} weight="fill" aria-hidden="true" />
        )}
        <span className={styles.badgeLabel}>
          {t(
            loginState === 'running'
              ? 'workspace.engineLoginWaiting'
              : loginState === 'failed'
                ? 'workspace.engineLoginFailed'
                : 'workspace.engineLoginAction',
            { name: report.engineName }
          )}
        </span>
      </button>
    )

  const guidance = report?.guidance
  const needsInstall = report?.status === 'missing'
  const title = guidance
    ? localized(locale, guidance.title)
    : // 引擎名的权威源是探针回报（它取自 descriptor）。探针本身都没回来时退到 engineId
      // ——**不要**在这里放一张「id → 显示名」的本地映射：那正是「抄一份闭集，
      // 它不跟着注册表长」，新增引擎会在这一行悄悄显示成另一个引擎的名字。
      t('workspace.engineProbeFailed', { name: report?.engineName ?? engineId })

  return (
    <Popover open={detailsOpen} onOpenChange={setDetailsOpen}>
      <PopoverAnchor asChild>
        <button
          type="button"
          className={styles.badge}
          data-blocked="true"
          title={title}
          aria-haspopup="dialog"
          aria-expanded={detailsOpen}
          onClick={() => setDetailsOpen((current) => !current)}
        >
          {/* 未登录已在上面短路成一键登录，到这里只剩「没装」与「探针失败」两档。 */}
          {needsInstall ? (
            <DownloadSimpleIcon size={13} weight="fill" aria-hidden="true" />
          ) : (
            <WarningCircleIcon size={13} weight="fill" aria-hidden="true" />
          )}
          <span className={styles.badgeLabel}>{title}</span>
        </button>
      </PopoverAnchor>

      <PopoverContent
        align="start"
        side="bottom"
        sideOffset={8}
        widthStrategy="content"
        className={styles.detailsPopover}
      >
        <section className={styles.card} role="status">
          <div className={styles.icon} data-install={needsInstall}>
            {needsInstall ? (
              <DownloadSimpleIcon size={20} weight="duotone" aria-hidden="true" />
            ) : (
              <WarningCircleIcon size={20} weight="duotone" aria-hidden="true" />
            )}
          </div>
          <div className={styles.body}>
            <strong>{title}</strong>
            <p>
              {(guidance?.description ? localized(locale, guidance.description) : null) ??
                // 探针错误原文是 CLI/系统给的（`command not found` 之类），不翻译。
                report?.error ??
                t('workspace.engineProbeFailedHint')}
            </p>
            {guidance?.commands.map((command) => (
              <div key={command.command} className={styles.commandRow}>
                <span>{localized(locale, command.label)}</span>
                <code>{command.command}</code>
              </div>
            ))}
            {guidance?.nextSteps.map((step) => (
              <p key={step[locale]} className={styles.nextStep}>
                {localized(locale, step)}
              </p>
            ))}
          </div>
          <Button variant="ghost" size="sm" onClick={() => void probe()}>
            {t('workspace.engineProbeRetry')}
          </Button>
        </section>
      </PopoverContent>
    </Popover>
  )
}
