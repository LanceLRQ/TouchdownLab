// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { defaultMarsConfig } from '@/core/mars/tianwen1Spec'
import { defaultSkipReentryConfig } from '@/core/reentry/change5Returner'
import { defaultLunarSimConfig } from '@/vehicle/change4'
import { missionConfig } from '@/vehicle/missions'
import { defaultAsteroidSimConfig } from '@/vehicle/tianwen2'
import { createToyStorage } from './storage'

const record = (data: unknown) => JSON.stringify({ v: 1, data })
const replay = { cam: 'NAV_CAMERA', t: 8256, rate: 16 } as const
const id = 'F9_RTLS'
const base = missionConfig(id)
const cloud: Record<string, string> = {}
const sdk = {
  isSupport: vi.fn(async () => true),
  getCloudStorage: vi.fn(async () => ({ ...cloud })),
  setCloudStorage: vi.fn(async (items: Record<string, string>) => { Object.assign(cloud, items) }),
  removeCloudStorage: vi.fn(async (keys: string[]) => { for (const key of keys) delete cloud[key] }),
}

beforeEach(() => {
  vi.useFakeTimers()
  localStorage.clear()
  for (const key of Object.keys(cloud)) delete cloud[key]
  vi.stubGlobal('toy', sdk)
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

it('访客立刻落盘，登录后不导入访客数据或跨账号恢复', async () => {
  sdk.getCloudStorage.mockRejectedValueOnce({ type: 'not_logged_in' })
  const guest = createToyStorage()
  await guest.load()
  guest.savePrefs({ muted: true })
  guest.saveLast(id)
  guest.saveDraft(id, { ...base, windEnabled: true, windSpeed: 9 }, base)
  guest.saveReplay(replay)
  const account = createToyStorage()
  await account.load()
  expect(account.drafts).toEqual([])
  expect(account.last).toBeUndefined()
  expect(account.prefs).toEqual({})
  expect(account.replay).toBeUndefined()
  expect(sdk.setCloudStorage).not.toHaveBeenCalled()
  vi.stubGlobal('toy', undefined)
  const local = createToyStorage()
  expect(local.getDraft(id, base)).toMatchObject({ windEnabled: true, windSpeed: 9 })
  expect(local.prefs.muted).toBe(true)
  expect(local.replay).toEqual(replay)
  expect(local.last).toBe(id)
})

it('一次云读，合并多次调整，只保存改动字段并按任务恢复默认', async () => {
  const store = createToyStorage()
  await store.load()
  expect(sdk.getCloudStorage).toHaveBeenCalledTimes(1)
  store.savePrefs({ volume: 0.6, locale: 'en' })
  store.savePrefs({ volume: 0.3, muted: true })
  store.saveLast(id)
  store.saveReplay(replay)
  for (const windSpeed of [5, 6, 8]) store.saveDraft(id, { ...base, windSpeed }, base)
  expect(sdk.setCloudStorage).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1000)
  expect(sdk.setCloudStorage).toHaveBeenCalledTimes(1)
  expect(JSON.parse(cloud.cfg_F9_RTLS).data).toEqual({ windSpeed: 8 })
  const other = createToyStorage()
  await other.load()
  expect(other.drafts).toEqual([id])
  expect(other.getDraft(id, base).windSpeed).toBe(8)
  expect(other.prefs).toEqual({ locale: 'en', volume: 0.3, muted: true })
  expect(other.replay).toEqual(replay)
  other.resetDraft(id)
  await other.flush()
  expect(cloud.cfg_F9_RTLS).toBeUndefined()
  expect(cloud.last).toBeDefined()
  expect(cloud.replay_TW2).toBeDefined()
})

it('四领域参数差异可复原，嵌套字段不互相覆盖', () => {
  vi.stubGlobal('toy', undefined)
  const store = createToyStorage()
  const gains = { ...base.gains, attitudeKp: { ...base.gains.attitudeKp, default: 2 }, attitudeKd: { ...base.gains.attitudeKd, default: 7 } }
  store.saveDraft(id, { ...base, gains, countdownDurationS: 12 }, base)
  const lunar = defaultLunarSimConfig('CE4_HOVER_HDA')
  store.saveDraft(lunar.profile, { ...lunar, manualSitePick: true, seed: 12 }, lunar)
  const mars = defaultMarsConfig({ profile: 'TW1_HOVER_HDA' })
  const storm = defaultMarsConfig({ profile: mars.profile, terrainPreset: 'DUST_STORM' })
  store.saveDraft(mars.profile, storm, mars)
  const tw2 = defaultAsteroidSimConfig()
  store.saveDraft(tw2.profile, { ...tw2, srpEnabled: false, thrustScale: .88 }, tw2)
  const reentry = defaultSkipReentryConfig()
  store.saveDraft('CE5_SKIP_REENTRY', { ...reentry, entryFpaOffsetDeg: .2 }, reentry)
  const restored = createToyStorage()
  expect(restored.getDraft(id, base)).toEqual({ ...base, gains, countdownDurationS: 12 })
  expect(restored.getDraft(lunar.profile, lunar)).toEqual({ ...lunar, manualSitePick: true, seed: 12 })
  expect(restored.getDraft(mars.profile, mars)).toEqual(storm)
  expect(restored.getDraft(tw2.profile, tw2)).toMatchObject({ srpEnabled: false, thrustScale: .88 })
  expect(restored.getDraft('CE5_SKIP_REENTRY', reentry)).toMatchObject({ entryFpaOffsetDeg: .2 })
})

it('云读期间的操作优先，未修改偏好仍取自云端', async () => {
  cloud.prefs = record({ night: true, volume: 0.8 })
  cloud.cfg_F9_RTLS = record({ windSpeed: 18 })
  cloud.cfg_F9_ASDS = record({ windSpeed: 7 })
  const store = createToyStorage()
  const loaded = store.load()
  store.savePrefs({ volume: 0.4 })
  store.saveDraft(id, { ...base, windSpeed: 4 }, base)
  store.resetDraft('F9_ASDS')
  await loaded
  expect(store.prefs).toEqual({ night: true, volume: 0.4 })
  expect(store.getDraft(id, base).windSpeed).toBe(4)
  expect(cloud.cfg_F9_ASDS).toBeUndefined()
})

it('忽略损坏记录、异常参数、错误任务和非同步字段', async () => {
  Object.assign(cloud, {
    last: record('invalid'), prefs: record({ night: true, quality: 'high', volume: 2 }),
    cfg_F9_RTLS: record({ vehicle: 'SUPER_HEAVY', landingEngineCount: 2, windSpeed: 900, payloadMass: -1 }),
    cfg_F9_ASDS: 'not JSON', cfg_BAD_ID: record({}), replay_TW2: record({ ...replay, cam: 'bad' }),
  })
  const store = createToyStorage()
  await store.load()
  expect(store.prefs).toEqual({ night: true })
  expect(store.last).toBeUndefined()
  expect(store.replay).toBeUndefined()
  expect(store.getDraft(id, base)).toEqual(base)
  expect(store.drafts).not.toContain('BAD_ID')
})

it('超长布障保留本地，云端每个值不超过 1024 字节，其他设备不误读残缺地形', async () => {
  const store = createToyStorage()
  await store.load()
  const mars = defaultMarsConfig()
  const customObstacles = [{ id: '石'.repeat(350), kind: 'BOULDER' as const, radiusM: 1, x: 0, y: 1, heightM: 1 }]
  store.saveDraft(mars.profile, { ...mars, customObstacles }, mars)
  await store.flush()
  expect(store.status).toBe('oversize')
  for (const value of Object.values(cloud)) expect(new TextEncoder().encode(value).length).toBeLessThanOrEqual(1024)
  const restored = createToyStorage()
  await restored.load()
  expect(restored.getDraft(mars.profile, mars).customObstacles).toEqual(customObstacles)
  localStorage.clear()
  const other = createToyStorage()
  await other.load()
  expect(other.drafts).toEqual([])
})

it('307044 限流退避重试，失败期间保留最新值', async () => {
  const store = createToyStorage()
  await store.load()
  sdk.setCloudStorage.mockRejectedValueOnce({ type: 'http_error', code: 307044 })
  store.saveLast(id)
  await store.flush()
  store.saveLast('SH_CATCH')
  expect(store.status).toBe('limited')
  await vi.advanceTimersByTimeAsync(900)
  expect(sdk.setCloudStorage).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(100)
  expect(cloud.last).toEqual(record('SH_CATCH'))
  expect(store.status).toBe('cloud')
})

it('网络异常时保留当前会话修改，切换账号不会沿用访客或其他账号的资料', async () => {
  cloud.last = record('SH_CATCH')
  const store = createToyStorage()
  await store.load()
  expect(store.last).toBe('SH_CATCH')
  sdk.setCloudStorage.mockRejectedValueOnce(new Error('offline'))
  store.saveLast('F9_ASDS')
  await store.flush()
  expect(store.last).toBe('F9_ASDS')
  expect(store.status).toBe('unsynced')
  await vi.advanceTimersByTimeAsync(1000)
  expect(store.status).toBe('cloud')
  expect(cloud.last).toBe(record('F9_ASDS'))
  sdk.getCloudStorage.mockResolvedValueOnce({})
  const other = createToyStorage()
  await other.load()
  expect(other.last).toBeUndefined()
  vi.stubGlobal('toy', undefined)
  expect(createToyStorage().last).toBeUndefined()
})

it('SDK 读写能力不齐时只使用本地，不申请账户资料', async () => {
  sdk.isSupport.mockResolvedValueOnce(false)
  const store = createToyStorage()
  await store.load()
  store.saveReplay({ ...replay, t: 0 })
  await store.flush()
  expect(sdk.getCloudStorage).not.toHaveBeenCalled()
  expect(sdk.setCloudStorage).not.toHaveBeenCalled()
  vi.stubGlobal('toy', undefined)
  expect(createToyStorage().replay?.t).toBe(0)
})
