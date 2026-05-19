export type DevConsoleTab = 'observer' | 'self-lab' | 'inspector'

export interface TargetChatTranscriptEntry {
  id: string
  role: 'user' | 'assistant'
  text: string
  detail: Nullable<string>
  tone?: 'default' | 'error'
  timestamp: number
}
