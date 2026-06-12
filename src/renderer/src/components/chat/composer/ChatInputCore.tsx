import { memo, type ReactElement, type ReactNode } from 'react'

import styles from '@/styles/components/chat/composer/ChatInput.module.css'

export interface ChatInputCoreProps {
  filePreview: ReactNode
  inputArea: ReactNode
}

function ChatInputCoreInner({ filePreview, inputArea }: ChatInputCoreProps): ReactElement {
  return (
    <>
      {filePreview}
      <div className={styles.textareaWrapper}>{inputArea}</div>
    </>
  )
}

export const ChatInputCore = memo(ChatInputCoreInner)
ChatInputCore.displayName = 'ChatInputCore'
