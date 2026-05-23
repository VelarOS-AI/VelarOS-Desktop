import type { IconWeight } from '@phosphor-icons/react'
import type React from 'react'

import type { PromptFeatureLabelKey } from '@shared/constants/promptFeatures'
import type { ChatPromptFeatureId } from '@shared/types'

export interface ChatInputSendDraft {
  value?: string
  files?: File[]
}

export interface ChatInputSelectionRange {
  start: number
  end: number
}

// ─── Composer submenu ────────────────────────────────────────────────────────

export type ComposerSubmenuId =
  | 'plugins'
  | 'skills'
  | 'thinking-depth'
  | 'permissions'
  | 'tool-surface'
  | 'run-profile'
  | 'tests'

// ─── Prompt feature label keys ───────────────────────────────────────────────

export type ChatInputPromptFeatureLabelKey = PromptFeatureLabelKey

// ─── Icon component type ─────────────────────────────────────────────────────
// ComponentType<P> excludes ForwardRefExoticComponent (used by phosphor icons).
// Define as a plain callable interface so both regular components and forwardRef
// icons are structurally assignable.
export interface ChatInputIconComponent {
  (props: { size?: number | string; weight?: IconWeight }): React.ReactNode
}

// ─── Prompt feature option shapes ────────────────────────────────────────────

export interface ChatInputPromptFeatureOption {
  id: ChatPromptFeatureId
  labelKey: ChatInputPromptFeatureLabelKey
  icon: ChatInputIconComponent
}

export interface ChatInputPromptFeatureGroupOption {
  id: string
  featureIds: ChatPromptFeatureId[]
  labelKey: ChatInputPromptFeatureLabelKey
  icon: ChatInputIconComponent
}

export interface ChatInputQueuedDraft {
  id: string
  value: string
  files: File[]
}

export interface ChatInputSkillOption {
  id: string
  label: string
  description?: string
}

export interface ChatInputManualTestPromptOption {
  id: string
  title: string
  description?: string
  prompt: string
}

// ─── Browser Web Speech API ────────────────────────────────────────────────
// TypeScript stdlib 未内置 Web Speech API 的完整类型，这里手动声明浏览器实现用到的最小接口集。

export interface BrowserSpeechRecognitionAlternative {
  readonly transcript: string
}

export interface BrowserSpeechRecognitionResult {
  readonly isFinal: boolean
  readonly length: number
  readonly [index: number]: BrowserSpeechRecognitionAlternative | undefined
}

export interface BrowserSpeechRecognitionResultList {
  readonly length: number
  readonly [index: number]: BrowserSpeechRecognitionResult | undefined
}

export interface BrowserSpeechRecognitionEvent {
  readonly resultIndex: number
  readonly results: BrowserSpeechRecognitionResultList
}

export interface BrowserSpeechRecognitionErrorEvent {
  readonly error?: string
  readonly message?: string
}

export interface BrowserSpeechRecognition {
  continuous: boolean
  interimResults: boolean
  lang: string
  maxAlternatives: number
  onresult: Nullable<(event: BrowserSpeechRecognitionEvent) => void>
  onerror: Nullable<(event: BrowserSpeechRecognitionErrorEvent) => void>
  onend: Nullable<() => void>
  start: () => void
  stop: () => void
  abort: () => void
}

export type BrowserSpeechRecognitionConstructor = new () => BrowserSpeechRecognition
