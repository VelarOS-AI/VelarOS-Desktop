import { lazy, type ReactElement, Suspense } from 'react'

import { Text } from '@velaros/ui/primitives/display/Text'

import {
  EMPTY_LIGHT_EDITOR_PROJECT_CONTEXT_INDEX,
  resolveLightEditorLanguagePath,
} from '@/features/workbench/models/lightEditorModel'
import type { WorkbenchThemeId } from '@/features/workbench/models/settings/workbenchPreferences'
import { fileLanguage } from '@/features/workbench/models/shared/workbenchUtils'
import type { WorkbenchLightEditorTab } from '@/features/workbench/types/workbenchTypes'
import { useI18n } from '@/i18n'

import styles from '@/styles/features/workbench/WorkbenchPage.module.css'

const LazyCodeMirrorEditor = lazy(async () => {
  const module = await import('@/features/workbench/components/editor/CodeMirrorEditor')

  return { default: module.CodeMirrorEditor }
})

interface WorkbenchLightFilePanelProps {
  tab: WorkbenchLightEditorTab
  workbenchTheme?: WorkbenchThemeId
  onContentChange?: (content: string) => void
  onSave?: () => void
  readOnly?: boolean
}

export function WorkbenchLightFilePanel({
  tab,
  readOnly = false,
  workbenchTheme = 'light-modern',
  onContentChange,
  onSave,
}: WorkbenchLightFilePanelProps): ReactElement {
  const { t } = useI18n()
  const languagePath = resolveLightEditorLanguagePath(tab)
  const language = fileLanguage(languagePath)

  return (
    <section className={styles.lightEditorPanel}>
      <div className={styles.lightEditorScroll}>
        <Suspense
          fallback={
            <Text tone="secondary" className={styles.lightEditorLoading}>
              {t('workbench.loadingFile')}
            </Text>
          }
        >
          <LazyCodeMirrorEditor
            projectRoot={tab.projectRoot}
            path={languagePath}
            language={language}
            value={tab.content}
            readOnly={readOnly || tab.truncated}
            disabled={false}
            projectContextIndex={EMPTY_LIGHT_EDITOR_PROJECT_CONTEXT_INDEX}
            workbenchTheme={workbenchTheme}
            onChange={(content) => onContentChange?.(content)}
            onOpenFind={() => undefined}
            onOpenGoToLine={() => undefined}
            onGoToDefinition={() => undefined}
            onSave={() => onSave?.()}
          />
        </Suspense>
        {!!tab.truncated && (
          <Text className={styles.lightEditorTruncated} tone="caption">
            {t('workbench.previewTruncated')}
          </Text>
        )}
      </div>
    </section>
  )
}
