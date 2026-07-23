import { lazy, type ReactElement, Suspense } from 'react'

import { Text } from '@velaros/ui/primitives/display/Text'
import { useWorkbenchI18n } from '@velaros/workbench/i18n'
import {
  EMPTY_LIGHT_EDITOR_PROJECT_CONTEXT_INDEX,
  resolveLightEditorLanguagePath,
} from '@velaros/workbench/models/lightEditorModel'
import type { WorkbenchThemeId } from '@velaros/workbench/models/settings/workbenchPreferences'
import { fileLanguage } from '@velaros/workbench/models/shared/workbenchUtils'
import type { WorkbenchLightEditorTab } from '@velaros/workbench/types/workbenchTypes'

import styles from '@/styles/features/workbench/WorkbenchPage.module.css'

const codeMirrorEditorModulePromise =
  import('@/features/workbench/components/editor/CodeMirrorEditor')

const LazyCodeMirrorEditor = lazy(async () => {
  const module = await codeMirrorEditorModulePromise

  return { default: module.CodeMirrorEditor }
})

const LazyWorkbenchOfficeFilePanel = lazy(async () => {
  const module = await import(
    '@/features/workbench/components/editor/WorkbenchOfficeFilePanel'
  )

  return { default: module.WorkbenchOfficeFilePanel }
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
  const { t } = useWorkbenchI18n()
  if (tab.officePreview)
    return (
      <section className={styles.lightEditorPanel}>
        <Suspense
          fallback={
            <div className={styles.officePreviewLoading} role="status">
              <Text tone="secondary">{t('common.loading')}</Text>
            </div>
          }
        >
          <LazyWorkbenchOfficeFilePanel tab={tab} />
        </Suspense>
      </section>
    )

  const languagePath = resolveLightEditorLanguagePath(tab)
  const language = fileLanguage(languagePath)

  return (
    <section className={styles.lightEditorPanel}>
      <div className={styles.lightEditorScroll}>
        <Suspense fallback={null}>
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
