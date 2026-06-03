import type { ModelMessage } from 'ai'

import { extractLatestUserTextFromMessages } from '../agent/IntentSignals'

class IntentTextExtractor {
  public extractLatestUserText(messages: ModelMessage[]): string {
    return extractLatestUserTextFromMessages(messages) ?? ''
  }
}

export { IntentTextExtractor }
export { IntentTextExtractor as TeamIntentMessageTextExtractor }
