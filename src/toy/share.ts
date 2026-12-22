import { isAsteroidProfile, isLunarProfile, isMarsProfile, isSkipReentryProfile, type RoutedMission, type ViewLocation } from '@/app/viewState'
import { HO3_REHEARSAL_DURATION_S } from '@/core/asteroid/ho3RehearsalData'
import { MISSIONS } from '@/vehicle/missions'
import { isReplayCamera, type ToyReplay } from './storage'

export interface ToyEntry {
  route: ViewLocation
  replay?: Omit<ToyReplay, 'rate'>
  tower?: boolean
}

export function replayPoint(t: unknown, cam: unknown): NonNullable<ToyEntry['replay']> {
  return {
    t: typeof t === 'number' && Number.isFinite(t) ? Math.min(HO3_REHEARSAL_DURATION_S, Math.max(0, t)) : 0,
    cam: isReplayCamera(cam) ? cam : 'ASTEROID_CHASE',
  }
}

export function readShare(search: string): ToyEntry | undefined {
  const query = new URLSearchParams(search)
  const id = query.get('m') ?? ''
  const mission = isAsteroidProfile(id) || isLunarProfile(id) || isMarsProfile(id) || isSkipReentryProfile(id)
    ? id : MISSIONS.find(m => m === id)
  if (query.get('v') !== '1' || !mission) return
  const home = query.get('view') === 'home'
  const route: ViewLocation = { view: home ? 'HOME' : 'SIMULATION', mission, explicitMission: true }
  if (home) return { route }
  const cam = query.get('cam')
  if (mission === 'TW2_REHEARSAL_REPLAY') {
    return { route, replay: replayPoint(Number(query.get('t')), cam) }
  }
  return { route, tower: mission === 'SH_CATCH' && query.get('stage') === 'catch' && cam === 'TOWER' }
}

export function sharePath(page: 'home' | 'prepare' | 'flight', mission: RoutedMission, replay?: ToyReplay) {
  if (page === 'home') return 'index.html'
  const query = new URLSearchParams({ v: '1', m: mission })
  if (page === 'prepare') query.set('view', 'home')
  else if (mission === 'SH_CATCH') {
    query.set('stage', 'catch')
    query.set('cam', 'TOWER')
  } else if (mission === 'TW2_REHEARSAL_REPLAY' && replay) {
    query.set('t', String(Math.round(replay.t * 1000) / 1000))
    query.set('cam', replay.cam)
  }
  return 'index.html?' + query
}
