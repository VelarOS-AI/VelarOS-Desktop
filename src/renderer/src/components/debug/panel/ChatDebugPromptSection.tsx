import type { ReactElement } from 'react'
import { Stack } from '@/components/ui'
import type { ChatTurnContextSnapshot } from '@/hooks/chat'
import { useI18n } from '@/i18n'
import { formatDebugValue } from '@/utils/chat/chatTrace.utils'
import styles from '@/styles/components/debug/panel/ChatDebugPanel.module.css'
import { getExpectedOutputLabel, getRuntimeSourceLabel, getWorkflowLabel } from './ChatDebug.shared'

interface ChatDebugPromptSectionProps {
  snapshot: ChatTurnContextSnapshot | null
}

export function ChatDebugPromptSection({
  snapshot,
}: ChatDebugPromptSectionProps): ReactElement {
  const { t, locale } = useI18n()

  if (!snapshot?.systemPrompt) {
    return <p className={styles.empty}>{t('debug.noPromptPreview')}</p>
  }

  return (
    <section className={styles.systemPromptSection}>
      {(!!snapshot.roleLabel || !!snapshot.roleDescription) && (
        <section className={styles.block}>
          <p className={styles.blockTitle}>{t('debug.role')}</p>
          <Stack gap="xs">
            <p className={styles.empty}>
              {snapshot.roleLabel}
              {!!snapshot.roleId && ` · ${snapshot.roleId}`}
            </p>
            {!!snapshot.roleDescription && (
              <p className={styles.empty}>{snapshot.roleDescription}</p>
            )}
            {!!snapshot.workflowType && (
              <p className={styles.empty}>
                {t('debug.workflow')} · {getWorkflowLabel(snapshot.workflowType, locale)}
              </p>
            )}
            {!!snapshot.roleExpectedOutput && (
              <p className={styles.empty}>
                {t('debug.expectedOutput')} ·{' '}
                {getExpectedOutputLabel(snapshot.roleExpectedOutput, locale)}
              </p>
            )}
            {!!snapshot.roleRouteNote && <p className={styles.empty}>{snapshot.roleRouteNote}</p>}
            {!!snapshot.roleRuntimeModel && (
              <Stack gap="xs">
                <p className={styles.empty}>
                  {t('debug.actualRuntimeModel')} · {snapshot.roleRuntimeModel.provider} /{' '}
                  {snapshot.roleRuntimeModel.model}
                </p>
                <p className={styles.empty}>
                  {t('debug.resolutionSource')} ·{' '}
                  {getRuntimeSourceLabel(snapshot.roleRuntimeModel.resolutionSource, locale)}
                </p>
                {!!snapshot.roleRuntimeModel.resolutionTrace.length && (
                  <pre className={styles.code}>
                    {formatDebugValue(snapshot.roleRuntimeModel.resolutionTrace)}
                  </pre>
                )}
                {!!snapshot.roleRuntimeModel.fallbackReason && (
                  <p className={styles.empty}>{snapshot.roleRuntimeModel.fallbackReason}</p>
                )}
              </Stack>
            )}
          </Stack>
        </section>
      )}

      {!!snapshot.roleSkillMarkdown && (
        <section className={styles.block}>
          <p className={styles.blockTitle}>{t('debug.roleSkill')}</p>
          <pre className={styles.code}>{snapshot.roleSkillMarkdown}</pre>
        </section>
      )}

      {!!snapshot.devEnvironmentContext && (
        <section className={styles.block}>
          <p className={styles.blockTitle}>{t('debug.devEnvironmentContext')}</p>
          <pre className={styles.code}>{snapshot.devEnvironmentContext}</pre>
        </section>
      )}

      {!!snapshot.promptSegments.length && (
        <section className={styles.block}>
          <p className={styles.blockTitle}>{t('debug.promptSegments')}</p>
          <pre className={styles.code}>{formatDebugValue(snapshot.promptSegments)}</pre>
        </section>
      )}

      {!!snapshot.skippedPromptSegments.length && (
        <section className={styles.block}>
          <p className={styles.blockTitle}>{t('debug.skippedPromptSegments')}</p>
          <pre className={styles.code}>{formatDebugValue(snapshot.skippedPromptSegments)}</pre>
        </section>
      )}

      <pre className={styles.code}>{snapshot.systemPrompt}</pre>
    </section>
  )
}
