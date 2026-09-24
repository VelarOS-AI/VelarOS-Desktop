import { Paragraph } from '@velaros-ai/ui/primitives/display/Paragraph'
import type { ReactElement } from 'react'

import type { ConversationRequestProjection } from '@shared/conversation/ConversationRequest'
import { useI18n } from '@/i18n'

import styles from '@/styles/components/debug/panel/ChatDebugPanel.module.css'

interface ChatDebugPromptSectionProps {
  request: Nullable<ConversationRequestProjection>
}

/** 最近一次封存的模型请求：Platform 编好的系统指令与请求消息原文（按上限截断）。 */
export function ChatDebugPromptSection({ request }: ChatDebugPromptSectionProps): ReactElement {
  const { t, locale } = useI18n()

  if (!request)
    return (
      <Paragraph spacing="none" className={styles.empty}>
        {t('debug.noPromptPreview')}
      </Paragraph>
    )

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
          {en ? 'Input tokens' : '输入 token'}: {value.inputTokens ?? '—'} ({value.precision ?? '—'}
          ) · {en ? 'Output budget' : '输出预算'}: {value.outputTokens}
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
