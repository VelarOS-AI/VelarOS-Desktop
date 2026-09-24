import { isEmpty } from '@velaros-ai/core'
import { Paragraph } from '@velaros-ai/ui/primitives/display/Paragraph'
import { Stack } from '@velaros-ai/ui/primitives/layout/Stack'
import type { ReactElement } from 'react'

import { type ChatTurnContextSnapshot } from '@hooks/chat'
import { formatDebugValue } from '@utils/chat/chatTrace.utils'
import { useI18n } from '@/i18n'

import { getExpectedOutputLabel, getRuntimeSourceLabel, getWorkflowLabel } from './ChatDebug.shared'

import styles from '@/styles/components/debug/panel/ChatDebugPanel.module.css'

interface ChatDebugPromptSectionProps {
  snapshot: Nullable<ChatTurnContextSnapshot>
}

function hasPromptPreviewContent(snapshot: ChatTurnContextSnapshot): boolean {
  return (
    !!snapshot.systemPrompt?.trim() ||
    !!snapshot.contextPhaseTelemetry ||
    !!snapshot.roleLabel ||
    !!snapshot.roleDescription ||
    !!snapshot.activeSkillMarkdown ||
    !!snapshot.devEnvironmentContext ||
    !isEmpty(snapshot.promptSegments) ||
    !isEmpty(snapshot.skippedPromptSegments)
  )
}

export function ChatDebugPromptSection({ snapshot }: ChatDebugPromptSectionProps): ReactElement {
  const { t, locale } = useI18n()

  if (snapshot?.requestSnapshot) {
    const request = snapshot.requestSnapshot
    const value = request.summary
    const en = locale === 'en-US'
    return (
      <section className={styles.systemPromptSection}>
        <section className={styles.block}>
          <Paragraph spacing="none" className={styles.blockTitle}>
            {en ? 'Sealed model request' : '封存模型请求'}
          </Paragraph>
          <Paragraph spacing="none">
            {value.model} · {en ? 'Turn' : '回合'} {request.turn} · {en ? 'Repair' : '修复'}{' '}
            {request.repair}
          </Paragraph>
          <Paragraph spacing="none">
            {en ? 'Input tokens' : '输入 token'}: {value.inputTokens ?? '—'} (
            {value.precision ?? '—'}) · {en ? 'Output budget' : '输出预算'}: {value.outputTokens}
          </Paragraph>
          {value.basis && <Paragraph spacing="none">{value.basis}</Paragraph>}
          <Paragraph spacing="none" className={styles.empty}>
            {en
              ? 'A sealed request does not confirm provider receipt.'
              : '请求已封存，不代表供应商已接收。'}
          </Paragraph>
          <pre className={styles.code}>{value.fingerprint}</pre>
        </section>
        <section className={styles.block}>
          <Paragraph spacing="none" className={styles.blockTitle}>
            {en ? 'System instructions' : '系统指令'}
            {value.systemTruncated ? (en ? ' · truncated' : ' · 已截断') : ''}
          </Paragraph>
          <pre className={styles.code}>{value.system}</pre>
        </section>
        <section className={styles.block}>
          <Paragraph spacing="none" className={styles.blockTitle}>
            {en ? 'Request messages' : '请求消息'}
            {value.messagesTruncated ? (en ? ' · truncated' : ' · 已截断') : ''}
          </Paragraph>
          {value.mediaOmitted && (
            <Paragraph spacing="none" className={styles.empty}>
              {en ? 'Media data is represented by placeholders.' : '图片和二进制数据以占位表示。'}
            </Paragraph>
          )}
          <pre className={styles.code}>{value.messages}</pre>
        </section>
      </section>
    )
  }

  if (!snapshot || !hasPromptPreviewContent(snapshot))
    return (
      <Paragraph spacing="none" className={styles.empty}>
        {t('debug.noPromptPreview')}
      </Paragraph>
    )

  return (
    <section className={styles.systemPromptSection}>
      {!!snapshot.contextPhaseTelemetry && (
        <section className={styles.block}>
          <Paragraph spacing="none" className={styles.blockTitle}>
            {t('debug.contextPhase')}
          </Paragraph>
          <Stack gap="xs">
            <Paragraph spacing="none" className={styles.empty}>
              {snapshot.contextPhaseTelemetry.phase === 'bootstrap'
                ? t('debug.contextPhaseBootstrap')
                : t('debug.contextPhaseOperational')}
            </Paragraph>
            <Paragraph spacing="none" className={styles.empty}>
              {t('debug.contextPhaseReason', {
                reason: snapshot.contextPhaseTelemetry.reason,
              })}
            </Paragraph>
            <Paragraph spacing="none" className={styles.empty}>
              {t('debug.contextPhaseMetrics', {
                promptChars: snapshot.contextPhaseTelemetry.systemPromptChars,
                toolCount: snapshot.contextPhaseTelemetry.allowedToolCount,
                schemaChars: snapshot.contextPhaseTelemetry.toolSchemaChars,
                schemaTokens: snapshot.contextPhaseTelemetry.estimatedToolSchemaTokens,
              })}
            </Paragraph>
          </Stack>
        </section>
      )}

      {(!!snapshot.roleLabel || !!snapshot.roleDescription) && (
        <section className={styles.block}>
          <Paragraph spacing="none" className={styles.blockTitle}>
            {t('debug.role')}
          </Paragraph>
          <Stack gap="xs">
            <Paragraph spacing="none" className={styles.empty}>
              {snapshot.roleLabel}
              {!!snapshot.roleId && ` · ${snapshot.roleId}`}
            </Paragraph>
            {!!snapshot.roleDescription && (
              <Paragraph spacing="none" className={styles.empty}>
                {snapshot.roleDescription}
              </Paragraph>
            )}
            {!!snapshot.workflowType && (
              <Paragraph spacing="none" className={styles.empty}>
                {t('debug.workflow')} · {getWorkflowLabel(snapshot.workflowType, locale)}
              </Paragraph>
            )}
            {!!snapshot.roleExpectedOutput && (
              <Paragraph spacing="none" className={styles.empty}>
                {t('debug.expectedOutput')} ·{' '}
                {getExpectedOutputLabel(snapshot.roleExpectedOutput, locale)}
              </Paragraph>
            )}
            {!!snapshot.roleRouteNote && (
              <Paragraph spacing="none" className={styles.empty}>
                {snapshot.roleRouteNote}
              </Paragraph>
            )}
            {!!snapshot.roleRuntimeModel && (
              <Stack gap="xs">
                <Paragraph spacing="none" className={styles.empty}>
                  {t('debug.actualRuntimeModel')} · {snapshot.roleRuntimeModel.provider} /{' '}
                  {snapshot.roleRuntimeModel.providerModel || snapshot.roleRuntimeModel.model}
                  {!!snapshot.roleRuntimeModel.providerModel &&
                    snapshot.roleRuntimeModel.providerModel !== snapshot.roleRuntimeModel.model &&
                    ` (${snapshot.roleRuntimeModel.model})`}
                </Paragraph>
                <Paragraph spacing="none" className={styles.empty}>
                  {t('debug.resolutionSource')} ·{' '}
                  {getRuntimeSourceLabel(snapshot.roleRuntimeModel.resolutionSource, locale)}
                </Paragraph>
                {snapshot.roleRuntimeModel.resolutionTrace &&
                  !isEmpty(snapshot.roleRuntimeModel.resolutionTrace) && (
                    <pre className={styles.code}>
                      {formatDebugValue(snapshot.roleRuntimeModel.resolutionTrace)}
                    </pre>
                  )}
                {!!snapshot.roleRuntimeModel.fallbackReason && (
                  <Paragraph spacing="none" className={styles.empty}>
                    {snapshot.roleRuntimeModel.fallbackReason}
                  </Paragraph>
                )}
              </Stack>
            )}
          </Stack>
        </section>
      )}

      {!!snapshot.activeSkillMarkdown && (
        <section className={styles.block}>
          <Paragraph spacing="none" className={styles.blockTitle}>
            {t('debug.activeSkills')}
          </Paragraph>
          <pre className={styles.code}>{snapshot.activeSkillMarkdown}</pre>
        </section>
      )}

      {!!snapshot.devEnvironmentContext && (
        <section className={styles.block}>
          <Paragraph spacing="none" className={styles.blockTitle}>
            {t('debug.devEnvironmentContext')}
          </Paragraph>
          <pre className={styles.code}>{snapshot.devEnvironmentContext}</pre>
        </section>
      )}

      {!isEmpty(snapshot.promptSegments) && (
        <section className={styles.block}>
          <Paragraph spacing="none" className={styles.blockTitle}>
            {t('debug.promptSegments')}
          </Paragraph>
          <pre className={styles.code}>{formatDebugValue(snapshot.promptSegments)}</pre>
        </section>
      )}

      {!isEmpty(snapshot.skippedPromptSegments) && (
        <section className={styles.block}>
          <Paragraph spacing="none" className={styles.blockTitle}>
            {t('debug.skippedPromptSegments')}
          </Paragraph>
          <pre className={styles.code}>{formatDebugValue(snapshot.skippedPromptSegments)}</pre>
        </section>
      )}

      {!!snapshot.systemPrompt?.trim() && (
        <section className={styles.block}>
          <Paragraph spacing="none" className={styles.blockTitle}>
            {t('debug.sections.prompt')}
          </Paragraph>
          <pre className={styles.code}>{snapshot.systemPrompt}</pre>
        </section>
      )}
    </section>
  )
}
