/**
 * 舞台工具条：左边**身份**，右边**能按的东西**。
 *
 * ## 判决（这一版推翻了什么）
 * 上一版这里是一条说明栏：「游戏舞台」四个字 + 一枚状态药丸，零个可点的控件。标题在告诉用户
 * 他已经知道的事（他就在游戏空间里），而真正该出现的两类信息一个都没有：**这是哪个工程 / 哪一幕**，
 * 以及**我现在能做什么**。所以：
 *  - 标题删掉，改成工程名 + 当前场景（`aria-label` 仍留在外层 section 上，可访问名不丢）；
 *  - 每个控件都接到真实路径：起停换幕走 IPC → 同一个游戏能力对象；重载/DevTools 直接打
 *    `<webview>`（游戏页面就跑在它里面）；缩放是纯 CSS 几何。
 *  - **能不能按由运行态与体检决定，不由「有没有这个功能」决定**：跑不起来的时候启动键根本不出现，
 *    而不是出现一个点了必然失败的按钮。
 */
import {
  ArrowClockwiseIcon,
  ArrowsClockwiseIcon,
  BugIcon,
  CameraIcon,
  PlayIcon,
  StopIcon,
  TerminalWindowIcon,
} from '@phosphor-icons/react'
import { isEmpty, isNotNull } from '@velaros-ai/core'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import { Text } from '@velaros-ai/ui/primitives/display/Text'
import { Select } from '@velaros-ai/ui/primitives/forms/Select'
import type { ReactElement } from 'react'

import type { GameStageSnapshot } from '@velaros/ipc'

import { type MessageKey, useI18n } from '@/i18n'

import type { GameStageAction } from './useGameStageModel'

import styles from '@/styles/features/game/GameWorkspaceStage.module.css'

const StatusLabelKeys: Record<GameStageSnapshot['runtime']['status'], MessageKey> = {
  idle: 'workspace.gameStageIdle',
  running: 'workspace.gameStageRunning',
  stopped: 'workspace.gameStageStopped',
}

interface GameStageToolbarProps {
  snapshot: GameStageSnapshot
  activeSceneId: Nullable<string>
  canStart: boolean
  pendingAction: Nullable<GameStageAction>
  debugOpen: boolean
  zoomPercent: number
  onStart: () => void
  onStop: () => void
  onRestart: () => void
  onSelectScene: (sceneId: string) => void
  onReload: () => void
  onOpenDevTools: () => void
  onScreenshot: () => void
  onZoomIn: () => void
  onZoomOut: () => void
  onZoomFit: () => void
  onToggleDebug: () => void
}

export function GameStageToolbar({
  snapshot,
  activeSceneId,
  canStart,
  pendingAction,
  debugOpen,
  zoomPercent,
  onStart,
  onStop,
  onRestart,
  onSelectScene,
  onReload,
  onOpenDevTools,
  onScreenshot,
  onZoomIn,
  onZoomOut,
  onZoomFit,
  onToggleDebug,
}: GameStageToolbarProps): ReactElement {
  const { t } = useI18n()
  const { overview, runtime } = snapshot
  const running = runtime.running
  const busy = isNotNull(pendingAction)
  const sceneOptions = (overview?.scenes ?? []).map((scene) => ({
    value: scene.id,
    label: scene.title ?? scene.id,
  }))

  return (
    <div className={styles.toolbar}>
      <div className={styles.identity}>
        <Text className={styles.projectName}>{overview?.name ?? t('workspace.gameRoot')}</Text>
        <Text className={styles.statusPill} data-game-status={runtime.status}>
          {t(StatusLabelKeys[runtime.status])}
        </Text>
      </div>

      <div className={styles.controls}>
        {running ? (
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            className={styles.primaryControl}
            onClick={onStop}
          >
            <StopIcon weight="fill" />
            <Text>{t('workspace.gameStageStop')}</Text>
          </Button>
        ) : (
          // 跑不起来时不摆一个「点了必然失败」的启动键——原因逐条摊在画面区的体检清单里。
          canStart && (
            <Button
              variant="default"
              size="sm"
              disabled={busy}
              className={styles.primaryControl}
              onClick={onStart}
            >
              <PlayIcon weight="fill" />
              <Text>{t('workspace.gameStageStart')}</Text>
            </Button>
          )
        )}
        {running && (
          <IconButton
            variant="ghost"
            size="icon-sm"
            label={t('workspace.gameStageRestart')}
            title={t('workspace.gameStageRestart')}
            disabled={busy}
            onClick={onRestart}
          >
            <ArrowClockwiseIcon />
          </IconButton>
        )}
        {running && (
          <IconButton
            variant="ghost"
            size="icon-sm"
            label={t('workspace.gameStageReload')}
            title={t('workspace.gameStageReload')}
            disabled={busy}
            onClick={onReload}
          >
            <ArrowsClockwiseIcon />
          </IconButton>
        )}

        {!isEmpty(sceneOptions) && (
          <div className={styles.sceneSelect}>
            <Select
              size="xs"
              value={activeSceneId}
              options={sceneOptions}
              placeholder={t('workspace.gameStageScene')}
              disabled={busy}
              onChange={onSelectScene}
            />
          </div>
        )}

        <div className={styles.zoomGroup} role="group" aria-label={t('workspace.gameStageZoomFit')}>
          <IconButton
            variant="ghost"
            size="icon-sm"
            label={t('workspace.gameStageZoomOut')}
            title={t('workspace.gameStageZoomOut')}
            onClick={onZoomOut}
          >
            <Text aria-hidden>−</Text>
          </IconButton>
          {/* 百分比本身就是「回到适应」的按钮：多一个独立的「适应」键只会挤，点数字更顺手。 */}
          <button
            type="button"
            className={styles.zoomValue}
            title={t('workspace.gameStageZoomFit')}
            aria-label={t('workspace.gameStageZoomFit')}
            onClick={onZoomFit}
          >
            {zoomPercent}%
          </button>
          <IconButton
            variant="ghost"
            size="icon-sm"
            label={t('workspace.gameStageZoomIn')}
            title={t('workspace.gameStageZoomIn')}
            onClick={onZoomIn}
          >
            <Text aria-hidden>+</Text>
          </IconButton>
        </div>

        {running && (
          <IconButton
            variant="ghost"
            size="icon-sm"
            label={t('workspace.gameStageScreenshot')}
            title={t('workspace.gameStageScreenshot')}
            disabled={busy}
            onClick={onScreenshot}
          >
            <CameraIcon />
          </IconButton>
        )}
        {running && (
          <IconButton
            variant="ghost"
            size="icon-sm"
            label={t('workspace.gameStageDevTools')}
            title={t('workspace.gameStageDevTools')}
            onClick={onOpenDevTools}
          >
            <TerminalWindowIcon />
          </IconButton>
        )}
        {running && (
          <IconButton
            variant={debugOpen ? 'secondary' : 'ghost'}
            size="icon-sm"
            label={t('workspace.gameStageDebugToggle')}
            title={t('workspace.gameStageDebugToggle')}
            onClick={onToggleDebug}
          >
            <BugIcon />
          </IconButton>
        )}
      </div>
    </div>
  )
}
