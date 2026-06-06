// 桌面端兼容出口；规范定义来自 @velaros/core/extensions。
import '@velaros/core/extensions'

import { AppError as SharedAppError } from './error'

globalThis.AppError = SharedAppError

export * from '@velaros/core/extensions'
