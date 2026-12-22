import { expect, it } from 'vitest'
import { MISSIONS } from '@/vehicle/missions'
import { ASTEROID_PROFILES, LUNAR_LOBBY_PROFILES, MARS_LOBBY_PROFILES } from '@/ui/homeLobbyDomains'
import { HO3_REHEARSAL_DURATION_S } from '@/core/asteroid/ho3RehearsalData'
import { readShare, sharePath } from './share'

const missions = [...MISSIONS, ...LUNAR_LOBBY_PROFILES, ...MARS_LOBBY_PROFILES, ...ASTEROID_PROFILES.map(p => p.id)]

it.each(missions)('分享位置能往返解析且不携带私人参数 %s', id => {
  expect(sharePath('home', id)).toBe('index.html')
  const prepare = sharePath('prepare', id)
  expect(prepare).toBe('index.html?v=1&m=' + id + '&view=home')
  expect(readShare(prepare.slice(10))?.route).toEqual({ view: 'HOME', mission: id, explicitMission: true })
  const flight = sharePath('flight', id)
  expect(readShare(flight.slice(10))?.route).toEqual({ view: 'SIMULATION', mission: id, explicitMission: true })
})

it('复盘链接只保留秒数与机位，越界时间截断，未知机位回退', () => {
  const path = sharePath('flight', 'TW2_REHEARSAL_REPLAY', { t: 8256, cam: 'NAV_CAMERA', rate: 32 })
  expect(path).toBe('index.html?v=1&m=TW2_REHEARSAL_REPLAY&t=8256&cam=NAV_CAMERA')
  for (const [t, expected] of [['-1', 0], ['0', 0], ['Infinity', 0], ['8256', 8256], ['14650', HO3_REHEARSAL_DURATION_S], ['1e7', HO3_REHEARSAL_DURATION_S]]) {
    expect(readShare('?v=1&m=TW2_REHEARSAL_REPLAY&t=' + t + '&cam=unknown')?.replay)
      .toEqual({ t: expected, cam: 'ASTEROID_CHASE' })
  }
})

it('未知版本与任务不导航，其他任务不执行捕获和复盘动作', () => {
  expect(readShare('?v=2&m=SH_CATCH')).toBeUndefined()
  expect(readShare('?v=1&m=missing')).toBeUndefined()
  expect(readShare('?v=1&m=F9_ASDS&stage=catch&cam=TOWER&t=8256')?.tower).toBe(false)
  expect(readShare('?v=1&m=SH_CATCH&stage=other&cam=TOWER')?.tower).toBe(false)
  expect(readShare('?v=1&m=SH_CATCH&stage=catch&cam=TOWER')?.tower).toBe(true)
})
