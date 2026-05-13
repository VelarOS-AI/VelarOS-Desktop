export type DevConsoleTab = 'observer' | 'self-lab' | 'inspector'

export type ClosedLoopPreparationMessageKey =
  | 'devConsole.closedLoopPreparingLedger'
  | 'devConsole.closedLoopPreparingTarget'
  | 'devConsole.closedLoopPreparingEvidence'
  | 'devConsole.closedLoopPreparingTargetChat'
  | 'devConsole.closedLoopDispatching'

export interface TargetChatTranscriptEntry {
  id: string
  role: 'user' | 'assistant'
  text: string
  detail: string | null
  tone?: 'default' | 'error'
  timestamp: number
}
