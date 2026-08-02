/**
 * 「没在跑」时画面区里的东西。**它是这次重构的主战场**。
 *
 * 上一版这里是一块占满的纯黑矩形，正中一行灰字「调用 game:run 启动预览」——那句话是写给模型的，
 * 却显示给人看：人调不了 `game:run`，只能去求 AI。现在这一格回答三个问题
 * （**前提是它说的话必须是真的**：三档前置各说各的话，任何一档都不许拿另一档的下一步搪塞）：
 *  1. **这是什么**：工程名、入口场景、场景/实体/预制体计数、画布尺寸、启动命令——全部来自磁盘清单；
 *  2. **能不能跑**：逐条体检，缺什么直接点名；
 *  3. **下一步**：全绿就给一个真能按的「启动」；不全绿就如实说清这一版为什么跑不起来，不摆假按钮。
 *
 * 它渲染在 letterbox 画框**里面**，所以即使游戏没跑，人也一眼看得出这个游戏是什么形状。
 */
import { CheckCircleIcon, WarningCircleIcon, XCircleIcon } from '@phosphor-icons/react'
import { isEmpty, isNotNull } from '@velaros-ai/core'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Paragraph } from '@velaros-ai/ui/primitives/display/Paragraph'
import { Text } from '@velaros-ai/ui/primitives/display/Text'
import type { ReactElement } from 'react'

import type { GameStageSnapshot } from '@velaros/ipc'

import { useI18n } from '@/i18n'

import type { GameStageCheckRow } from './gameStageReadiness'

import styles from '@/styles/features/game/GameWorkspaceStage.module.css'

const CheckIcons = {
  pass: CheckCircleIcon,
  warn: WarningCircleIcon,
  fail: XCircleIcon,
} as const

const CheckStateLabelKeys = {
  pass: 'workspace.gameStageCheckPass',
  warn: 'workspace.gameStageCheckWarn',
  fail: 'workspace.gameStageCheckFail',
} as const

interface GameStageEmptyStateProps {
  snapshot: GameStageSnapshot
  /** 主进程的第一份快照到了没有；没到就只说「正在读取」，不拿占位值下结论。 */
  snapshotLoaded: boolean
  checks: readonly GameStageCheckRow[]
  canStart: boolean
  busy: boolean
  onStart: () => void
}

export function GameStageEmptyState({
  snapshot,
  snapshotLoaded,
  checks,
  canStart,
  busy,
  onStart,
}: GameStageEmptyStateProps): ReactElement {
  const { t } = useI18n()
  const { overview, projectRoot } = snapshot

  // 三档「连摘要都谈不上」的前置：还没读回来、没绑目录、清单缺席或坏掉。
  // 它们没有体检可做，也没有可按的键——但**三句话各不相同**，因为下一步各不相同。
  if (!snapshotLoaded) return <EmptyNotice hint={t('workspace.gameStageLoading')} />
  if (!isNotNull(projectRoot)) return <EmptyNotice hint={t('workspace.gameStageNoWorkspaceRoot')} />
  if (!isNotNull(overview))
    return snapshot.readiness.projectManifest === 'unreadable' ? (
      // 清单在、读不出来：说「去修它」而不是「去建一份」——后者事实错、动作也做不成
      // （建的时候会撞上已存在的文件）。
      <EmptyNotice
        title={t('workspace.gameStageBrokenProjectTitle')}
        hint={t('workspace.gameStageBrokenProjectHint')}
      />
    ) : (
      <EmptyNotice
        title={t('workspace.gameStageNoProjectTitle')}
        hint={t('workspace.gameStageNoProjectHint')}
      />
    )

  const entityTotal = overview.scenes.reduce((total, scene) => total + scene.entityCount, 0)
  const entryScene = overview.scenes.find((scene) => scene.id === overview.entrySceneId)

  return (
    <div className={styles.emptyState}>
      <Text className={styles.emptyTitle}>{overview.name}</Text>
      <dl className={styles.summaryGrid}>
        <SummaryCell
          label={t('workspace.gameStageSummaryEntry')}
          value={entryScene?.title ?? overview.entrySceneId ?? t('workspace.gameStageSummaryUnset')}
        />
        <SummaryCell
          label={t('workspace.gameStageSummaryScenes')}
          value={String(overview.scenes.length)}
        />
        <SummaryCell label={t('workspace.gameStageSummaryEntities')} value={String(entityTotal)} />
        <SummaryCell
          label={t('workspace.gameStageSummaryPrefabs')}
          value={String(overview.prefabCount)}
        />
        <SummaryCell
          label={t('workspace.gameStageSummaryCanvas')}
          value={`${overview.canvasWidth} × ${overview.canvasHeight}`}
        />
        <SummaryCell
          label={t('workspace.gameStageSummaryDevCommand')}
          // 声明了命令就照实显示；没声明就说清「宿主内置服务」——这一格不许回落成一条
          // 运行时根本不会执行的命令（那正是缺省改判后最容易长出来的谎）。
          value={overview.devCommand ?? t('workspace.gameStageSummaryDevBuiltinHost')}
        />
      </dl>

      {!isEmpty(overview.unreadableScenePaths) && (
        <Paragraph spacing="none" className={styles.emptyWarning}>
          {t('workspace.gameStageUnreadableScenes', {
            count: String(overview.unreadableScenePaths.length),
            paths: overview.unreadableScenePaths.join('、'),
          })}
        </Paragraph>
      )}

      <div className={styles.checklist}>
        <Text className={styles.checklistTitle}>{t('workspace.gameStageChecklistTitle')}</Text>
        <ul className={styles.checklistRows}>
          {checks.map((row) => {
            const Icon = CheckIcons[row.state]
            return (
              <li key={row.id} className={styles.checkRow} data-check-state={row.state}>
                <Icon
                  className={styles.checkIcon}
                  weight="fill"
                  aria-label={t(CheckStateLabelKeys[row.state])}
                />
                <Text>{t(row.labelKey, row.params)}</Text>
              </li>
            )
          })}
        </ul>
      </div>

      {canStart ? (
        <Button variant="default" size="sm" disabled={busy} onClick={onStart}>
          {t('workspace.gameStageStart')}
        </Button>
      ) : (
        <div className={styles.blockedNote}>
          <Text className={styles.blockedTitle}>{t('workspace.gameStageBlockedTitle')}</Text>
          <Paragraph spacing="none" className={styles.emptyHint}>
            {t('workspace.gameStageBlockedBody')}
          </Paragraph>
        </div>
      )}
    </div>
  )
}

function EmptyNotice({ title, hint }: { title?: string; hint: string }): ReactElement {
  return (
    <div className={styles.emptyState}>
      {!!title && <Text className={styles.emptyTitle}>{title}</Text>}
      <Paragraph spacing="none" className={styles.emptyHint}>
        {hint}
      </Paragraph>
    </div>
  )
}

function SummaryCell({ label, value }: { label: string; value: string }): ReactElement {
  return (
    <div className={styles.summaryCell}>
      <dt className={styles.summaryLabel}>{label}</dt>
      <dd className={styles.summaryValue}>{value}</dd>
    </div>
  )
}
