export * from '@velaros/core/extensions'

import { AppError as CoreAppError } from '@velaros/core/error'

globalThis.AppError = CoreAppError
