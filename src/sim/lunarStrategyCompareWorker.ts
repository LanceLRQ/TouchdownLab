import type { LunarSimConfig } from '@/core/lunar/types'
import { compareLunarStrategies } from './lunarStrategyCompare'

if (typeof self !== 'undefined' && typeof document === 'undefined') {
  self.onmessage = (event: MessageEvent<LunarSimConfig>) => self.postMessage(compareLunarStrategies(event.data))
}
