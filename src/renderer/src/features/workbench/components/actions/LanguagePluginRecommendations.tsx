import { DownloadSimpleIcon, PuzzlePieceIcon, SpinnerGapIcon } from '@phosphor-icons/react'
import type { ReactElement } from 'react'

import { isEmpty } from '@velaros/core'
import { Button } from '@velaros/ui/primitives/buttons/Button'
import { Text } from '@velaros/ui/primitives/display/Text'
import { useWorkbenchI18n } from '@velaros/workbench/i18n'
import type {
  WorkbenchLanguagePluginDescriptor,
  WorkbenchLanguagePluginRecommendation,
} from '@velaros/workbench/models/editor/workbenchLanguagePluginModel'

import styles from '@/styles/features/workbench/WorkbenchPage.module.css'

interface LanguagePluginRecommendationsProps {
  recommendations: WorkbenchLanguagePluginRecommendation[]
  downloadedPluginIds: ReadonlySet<string>
  downloadingPluginId: Nullable<string>
  onDownloadPlugin: (plugin: WorkbenchLanguagePluginDescriptor) => void
}

export function LanguagePluginRecommendations({
  recommendations,
  downloadedPluginIds,
  downloadingPluginId,
  onDownloadPlugin,
}: LanguagePluginRecommendationsProps): Nullable<ReactElement> {
  const { t } = useWorkbenchI18n()
  const visibleRecommendations = recommendations.filter(
    (recommendation) =>
      !downloadedPluginIds.has(recommendation.plugin.id) ||
      downloadingPluginId === recommendation.plugin.id
  )

  if (isEmpty(visibleRecommendations)) return null

  return (
    <section className={styles.languagePluginSection}>
      <div className={styles.languagePluginHeader}>
        <Text tone="caption">{t('workbench.languagePlugins')}</Text>
      </div>
      <div className={styles.languagePluginList}>
        {visibleRecommendations.map((recommendation) => {
          const isDownloaded = downloadedPluginIds.has(recommendation.plugin.id)
          const isDownloading = downloadingPluginId === recommendation.plugin.id

          return (
            <div key={recommendation.plugin.id} className={styles.languagePluginItem}>
              <span className={styles.languagePluginIcon}>
                <PuzzlePieceIcon size={14} />
              </span>
              <span className={styles.languagePluginCopy}>
                <Text truncate className={styles.languagePluginName}>
                  {recommendation.plugin.label}
                </Text>
                <Text truncate tone="caption" className={styles.languagePluginMeta}>
                  {[
                    recommendation.selectedFileMatched
                      ? t('workbench.languagePluginCurrentFile')
                      : null,
                    t('workbench.languagePluginMatchCount', {
                      count: recommendation.matchedFileCount,
                    }),
                  ]
                    .filter((value) => !!value)
                    .join(' · ')}
                </Text>
              </span>
              <Button
                size="sm"
                variant={isDownloaded ? 'ghost' : 'outline'}
                disabled={isDownloaded || isDownloading}
                onClick={() => onDownloadPlugin(recommendation.plugin)}
              >
                {isDownloading ? (
                  <SpinnerGapIcon size={13} className={styles.spinIcon} />
                ) : (
                  <DownloadSimpleIcon size={13} />
                )}
                <Text truncate>
                  {isDownloaded
                    ? t('workbench.languagePluginDownloaded')
                    : isDownloading
                      ? t('workbench.languagePluginDownloading')
                      : t('workbench.languagePluginDownload')}
                </Text>
              </Button>
            </div>
          )
        })}
      </div>
    </section>
  )
}
