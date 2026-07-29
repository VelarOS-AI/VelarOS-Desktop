import {
  resolveStreamdownMarkdownMode,
  STREAMDOWN_MARKDOWN_CONTROLS,
  STREAMDOWN_MARKDOWN_LINK_SAFETY,
  STREAMDOWN_MARKDOWN_PLUGINS,
} from '@velaros-ai/ui/conversation/markdown/streamdownMarkdown.config'
import type { ReactElement } from 'react'
import { Streamdown } from 'streamdown'

import type { ChatWorkspaceStageSkillPreview } from '@/features/chat/surfaces/ChatWorkspaceStageChrome'

import stageStyles from '@/styles/features/chat/ChatWorkspaceStageChrome.module.css'

interface ChatSkillPreviewPanelProps {
  skill: ChatWorkspaceStageSkillPreview
}

export function ChatSkillPreviewPanel({ skill }: ChatSkillPreviewPanelProps): ReactElement {
  return (
    <div className={stageStyles.skillPreviewStageBody} aria-readonly="true">
      <header className={stageStyles.skillPreviewHeader}>
        <h2 className={stageStyles.skillPreviewTitle}>{skill.label}</h2>
        {!!skill.description && (
          <p className={stageStyles.skillPreviewDescription}>{skill.description}</p>
        )}
      </header>
      <div className={stageStyles.skillPreviewMarkdown}>
        <Streamdown
          mode={resolveStreamdownMarkdownMode({ isStreaming: false })}
          plugins={STREAMDOWN_MARKDOWN_PLUGINS}
          controls={STREAMDOWN_MARKDOWN_CONTROLS}
          linkSafety={STREAMDOWN_MARKDOWN_LINK_SAFETY}
        >
          {skill.content}
        </Streamdown>
      </div>
    </div>
  )
}
