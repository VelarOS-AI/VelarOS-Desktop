import { DownloadSimpleIcon, PuzzlePieceIcon, SpinnerGapIcon } from '@phosphor-icons/react'
import type { ReactElement } from 'react'
import { Button } from '@/components/ui'
import { useI18n } from '@/i18n'
import styles from '@/styles/features/workbench/WorkbenchPage.module.css'
import type {
  WorkbenchLanguagePluginDescriptor,
  WorkbenchLanguagePluginRecommendation,
} from '@/features/workbench/models/editor/workbenchLanguagePluginModel'

interface WorkbenchLanguagePluginRecommendationsProps {
  recommendations: WorkbenchLanguagePluginRecommendation[]
  downloadedPluginIds: ReadonlySet<string>
  downloadingPluginId: string | null
  onDownloadPlugin: (plugin: WorkbenchLanguagePluginDescriptor) => void
}

export function WorkbenchLanguagePluginRecommendations({
  recommendations,
  downloadedPluginIds,
  downloadingPluginId,
  onDownloadPlugin,
}: WorkbenchLanguagePluginRecommendationsProps): ReactElement | null {
  const { t } = useI18n()

  if (!recommendations.length) {
    return null
  }

  return (
    <section className={styles.languagePluginSection}>
      <div className={styles.languagePluginHeader}>
        <span>{t('workbench.languagePlugins')}</span>
      </div>
      <div className={styles.languagePluginList}>
        {recommendations.map((recommendation) => {
          const isDownloaded = downloadedPluginIds.has(recommendation.plugin.id)
          const isDownloading = downloadingPluginId === recommendation.plugin.id

          return (
            <div key={recommendation.plugin.id} className={styles.languagePluginItem}>
              <span className={styles.languagePluginIcon}>
                <PuzzlePieceIcon size={14} />
              </span>
              <span className={styles.languagePluginCopy}>
                <span className={styles.languagePluginName}>{recommendation.plugin.label}</span>
                <span className={styles.languagePluginMeta}>
                  {[
                    recommendation.selectedFileMatched
                      ? t('workbench.languagePluginCurrentFile')
                      : null,
                    t('workbench.languagePluginMatchCount', {
                      count: recommendation.matchedFileCount,
                    }),
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </span>
              <Button
                type="button"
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
                {isDownloaded
                  ? t('workbench.languagePluginDownloaded')
                  : isDownloading
                    ? t('workbench.languagePluginDownloading')
                    : t('workbench.languagePluginDownload')}
              </Button>
            </div>
          )
        })}
      </div>
    </section>
  )
}
