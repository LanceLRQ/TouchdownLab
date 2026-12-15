import { expect, it } from 'vitest'
import { computeQueqiaoLink } from './lunarRelay'

function link(z: number, mainThrottle = 1) {
  return computeQueqiaoLink({ altitudeM: z, mainThrottle }, { position: { x: 0, y: 0, z } })
}

it('斜距连续影响单向光行时，往返为两倍', () => {
  const nominal = link(100)
  expect(nominal).toMatchObject({ status: 'LOCKED', signalDbm: -94, band: 'X/S' })
  expect(nominal.oneWayS).toBeCloseTo(1.49, 1)
  expect(nominal.rttS).toBe(2 * nominal.oneWayS)
  expect(link(100100).oneWayS).toBeCloseTo(nominal.oneWayS - 100 / 299792.458, 10)
})

it('近地羽流减弱信号，关机恢复且不改变时延', () => {
  expect(link(5)).toMatchObject({ status: 'PLUME_ATTEN', signalDbm: -97 })
  expect(link(5, 0)).toMatchObject({ status: 'LOCKED', signalDbm: -94, rttS: link(5).rttS })
})
