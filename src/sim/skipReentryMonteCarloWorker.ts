import { runSkipReentryTrial, type SkipReentryTrial } from './skipReentryMonteCarlo'

if (typeof self !== 'undefined' && typeof document === 'undefined') {
  self.onmessage = (event: MessageEvent<SkipReentryTrial>) => self.postMessage(runSkipReentryTrial(event.data))
}
