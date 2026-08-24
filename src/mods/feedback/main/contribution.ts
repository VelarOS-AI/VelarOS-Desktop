import { defineDesktopModMainContribution } from '../../mainRegistry'
import { FeedbackModId } from '../identity'

export const FeedbackModMainContribution = defineDesktopModMainContribution({
  modId: FeedbackModId,
  trust: 'bundled-official',
  services: [],
  ipc: [],
  lifecycle: [],
  kernelModules: [],
  capabilities: [],
})
