/**
 * 引导屏内嵌插件推荐面板：不跳插件市场，直接在暗幕舞台上列卡安装。
 *
 * - 只为官方成员推荐 AirJelly，并单独说明它如何使用本机已登录账号接入官方模型；
 * - AirJelly 安装完成后由主进程激活事务**自动配置** chat 服务商为 airjelly / ultra，
 *   本组件只根据最终安装状态给出 ✓，不维护第二份配置写入；
 * - 不自动推进，让用户有时间确认官方账号专属的推荐内容并主动进入下一步。
 */
import { type ReactElement } from 'react'
import type { AppResourcePluginId } from '@velaros-ai/core/types'

import { useAppResourcePluginSettings } from '@hooks/settings/useAppResourcePluginSettings'
import { useI18n } from '@/i18n'

import styles from '@/styles/features/onboarding/TourOverlay.module.css'

const OfferedPluginIds: readonly AppResourcePluginId[] = ['airjelly-injector']

const OfferBlurbKeys = {
  'airjelly-injector': 'tour.pluginAirJellyBlurb',
} as const

export function TourPluginOffer(): ReactElement {
  const { t } = useI18n()
  const model = useAppResourcePluginSettings()

  const offered = model.plugins.filter((plugin) =>
    (OfferedPluginIds as readonly string[]).includes(plugin.id)
  )
  const airJelly = offered.find((plugin) => plugin.id === 'airjelly-injector')
  const airJellyInstalled = !!airJelly && airJelly.action.kind === 'toggle'

  return (
    <div className={styles.offerList}>
      {offered.map((plugin) => {
        const blurbKey = OfferBlurbKeys[plugin.id as keyof typeof OfferBlurbKeys]
        return (
          <div key={plugin.id} className={styles.offerRow}>
            <div className={styles.offerMeta}>
              <span className={styles.offerName}>{plugin.title}</span>
              <span className={styles.offerBlurb}>
                {blurbKey ? t(blurbKey) : plugin.description}
              </span>
            </div>
            <div className={styles.offerAction}>
              {plugin.action.kind === 'install' && (
                <button
                  type="button"
                  className={styles.offerButton}
                  data-tour-voice-option={t('tour.pluginInstallAction')}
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

      {airJellyInstalled && airJelly?.action.kind === 'toggle' && airJelly.action.enabled && (
        <div className={styles.offerConfigured}>{t('tour.pluginConfigured')}</div>
      )}
    </div>
  )
}
