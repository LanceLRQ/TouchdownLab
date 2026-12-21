import { runMarsMonteCarlo, type MarsBatchRequest } from './marsMonteCarlo'

if (typeof self !== 'undefined' && typeof document === 'undefined') {
  self.onmessage = (event: MessageEvent<MarsBatchRequest>) => self.postMessage(runMarsMonteCarlo(event.data))
}
