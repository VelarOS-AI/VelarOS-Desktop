/**
 * 引导屏内嵌插件推荐面板：不跳插件市场，直接在暗幕舞台上列卡安装。
 *
 * - 推荐 AirJelly（官方模型直连，官方账号才在目录里）+ Whisper（本地语音识别，
 *   装完聊天输入框就能语音发消息）；
 * - AirJelly 安装完成后**自动配置** chat 服务商为 airjelly / 模型 lite（provider-script
 *   可用性由主进程 normalizer 兜底，注册有延迟所以带重试），配置成功给出 ✓ 并
 *   稍候自动进入下一步。
 */
import { type ReactElement, useEffect, useRef, useState } from 'react'

import type { AppResourcePluginId, ChatProviderId } from '@velaros/core/types'

import { useMemoizedFn, useTimerScope } from '@hooks/generic'
import { useAppResourcePluginSettings } from '@hooks/settings/useAppResourcePluginSettings'
import { useI18n } from '@/i18n'
import { rendererIpc } from '@/ipc'

import styles from '@/styles/features/onboarding/TourOverlay.module.css'

const OfferedPluginIds: readonly AppResourcePluginId[] = ['airjelly-injector', 'whisper']
// provider-script 服务商 id 运行时注册，静态联合类型里没有，此处显式收窄。
const AirJellyProviderId = 'airjelly' as ChatProviderId
const AutoConfigureModel = 'lite'
const AutoConfigureRetryMs = 1200
const AutoConfigureRetryLimit = 8
const AutoAdvanceDelayMs = 1800

const OfferBlurbKeys = {
  'airjelly-injector': 'tour.pluginAirJellyBlurb',
  whisper: 'tour.pluginWhisperBlurb',
} as const

interface TourPluginOfferProps {
  /** AirJelly 装好并自动配置成功后，稍候自动推进引导。 */
  onAutoAdvance: () => void
}

export function TourPluginOffer({ onAutoAdvance }: TourPluginOfferProps): ReactElement {
  const { t } = useI18n()
  const timers = useTimerScope('TourPluginOffer')
  const model = useAppResourcePluginSettings()
  const [configured, setConfigured] = useState(false)
  const configureStartedRef = useRef(false)

  const offered = model.plugins.filter((plugin) =>
    (OfferedPluginIds as readonly string[]).includes(plugin.id)
  )
  const airJelly = offered.find((plugin) => plugin.id === 'airjelly-injector')
  const airJellyInstalled = !!airJelly && airJelly.action.kind === 'toggle'

  /**
   * 自动配置 AirJelly Lite：安装完成 → 尝试写 chat 配置（provider 脚本注册有延迟，
   * normalizer 会把「脚本还没就绪」的写入静默回退，所以写后验证 + 重试）。
   */
  const configureAirJellyLite = useMemoizedFn(async (attempt: number): Promise<void> => {
    const current = await rendererIpc.settings.getChatConfig()
    if (!current.ok) return
    if (current.data.provider === AirJellyProviderId) {
      setConfigured(true)
      timers.after(AutoAdvanceDelayMs, onAutoAdvance, { label: 'tourOffer.autoAdvance' })
      return
    }

    await rendererIpc.settings.setChatConfig({
      ...current.data,
      provider: AirJellyProviderId,
      apiKey: '',
      baseURL: '',
      model: AutoConfigureModel,
    })
    const verify = await rendererIpc.settings.getChatConfig()
    if (verify.ok && verify.data.provider === AirJellyProviderId) {
      setConfigured(true)
      timers.after(AutoAdvanceDelayMs, onAutoAdvance, { label: 'tourOffer.autoAdvance' })
      return
    }
    if (attempt >= AutoConfigureRetryLimit) return
    timers.after(AutoConfigureRetryMs, () => void configureAirJellyLite(attempt + 1), {
      label: 'tourOffer.configureRetry',
    })
  })

  useEffect(() => {
    if (!airJellyInstalled || configureStartedRef.current) return
    configureStartedRef.current = true
    void configureAirJellyLite(0)
  }, [airJellyInstalled, configureAirJellyLite])

  return (
    <div className={styles.offerList}>
      {offered.map((plugin) => {
        const blurbKey = OfferBlurbKeys[plugin.id as keyof typeof OfferBlurbKeys]
        return (
          <div key={plugin.id} className={styles.offerRow}>
            <div className={styles.offerMeta}>
              <span className={styles.offerName}>{plugin.title}</span>
              <span className={styles.offerBlurb}>{blurbKey ? t(blurbKey) : plugin.description}</span>
            </div>
            <div className={styles.offerAction}>
              {plugin.action.kind === 'install' && (
                <button
                  type="button"
                  className={styles.offerButton}
                  onClick={() => model.install(plugin.id)}
                >
                  {t('tour.pluginInstallAction')}
                </button>
              )}
              {plugin.action.kind === 'progress' && (
                <span className={styles.offerProgress}>
                  {plugin.action.percent === null
                    ? plugin.action.phaseLabel
                    : `${plugin.action.percent}%`}
                </span>
              )}
              {plugin.action.kind === 'toggle' && (
                <span className={styles.offerDone}>✓ {t('tour.pluginInstalled')}</span>
              )}
            </div>
          </div>
        )
      })}

      {configured && (
        <div className={styles.offerConfigured}>{t('tour.pluginConfigured')}</div>
      )}
    </div>
  )
}
