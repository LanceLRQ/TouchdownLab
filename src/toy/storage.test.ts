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
  getCloudStorage: vi.fn(async (keys?: string[]) => keys
    ? Object.fromEntries(keys.filter(key => key in cloud).map(key => [key, cloud[key]])) : { ...cloud }),
  setCloudStorage: vi.fn(async (items: Record<string, string>) => { Object.assign(cloud, items) }),
  removeCloudStorage: vi.fn(async (keys: string[]) => { for (const key of keys) delete cloud[key] }),
}

beforeEach(() => {
  vi.useFakeTimers()
  localStorage.clear()
  for (const key of Object.keys(cloud)) delete cloud[key]
  cloud.owner_v1 = 'account-a'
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

it('只在初始化读取全部存档，合并多次调整，只保存改动字段并按任务恢复默认', async () => {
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
  expect(sdk.getCloudStorage).toHaveBeenLastCalledWith(['owner_v1'])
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

it('迟到的云数据保留未编辑字段，UI 继续用旧快照修改参数时仍逐项合并', async () => {
  cloud.cfg_F9_RTLS = record({ payloadMass: 13900, windEnabled: true, windSpeed: 18, attitudeKd: 7 })
  cloud.cfg_F9_ASDS = record({ payloadMass: 12800 })
  const store = createToyStorage()
  const loaded = store.load()
  const first = { ...base, windSpeed: 4 }
  store.saveDraft(id, first, base, base)
  const second = { ...first, windSpeed: base.windSpeed, dryMass: 26000 }
  store.saveDraft(id, second, base, first)
  await loaded
  expect(JSON.parse(cloud.cfg_F9_RTLS).data).toEqual({ payloadMass: 13900, windEnabled: true, dryMass: 26000, attitudeKd: 7 })
  const gains = { ...second.gains, attitudeKp: { ...second.gains.attitudeKp, default: 2 } }
  store.saveDraft(id, { ...second, gains }, base, second)
  const other = missionConfig('F9_ASDS')
  store.saveDraft('F9_ASDS', { ...other, windEnabled: !other.windEnabled }, other, other)
  await store.flush()
  expect(JSON.parse(cloud.cfg_F9_RTLS).data).toEqual({ payloadMass: 13900, windEnabled: true, dryMass: 26000, attitudeKd: 7, attitudeKp: 2 })
  expect(store.getDraft('F9_ASDS', other).payloadMass).toBe(12800)
})

it('读取期间明确恢复默认会清掉整个旧方案，随后修改只保留新字段', async () => {
  const mars = defaultMarsConfig()
  cloud['cfg_' + mars.profile] = record({ windSpeedMps: 16, manualEdlGates: true })
  const store = createToyStorage()
  const loaded = store.load()
  store.saveDraft(mars.profile, { ...mars, seed: 21 }, mars, mars)
  store.resetDraft(mars.profile)
  store.saveDraft(mars.profile, { ...mars, seed: 22 }, mars, mars)
  await loaded
  expect(store.getDraft(mars.profile, mars)).toEqual({ ...mars, seed: 22 })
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
  sdk.getCloudStorage.mockResolvedValueOnce({ owner_v1: 'account-b' })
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

it('首次云读成功后才建立不含用户信息的随机归属标记，写入失败时不开启云同步', async () => {
  delete cloud.owner_v1
  sdk.getCloudStorage.mockRejectedValueOnce(new Error('offline'))
  const offline = createToyStorage()
  await offline.load()
  expect(offline.status).toBe('local')
  expect(sdk.setCloudStorage).not.toHaveBeenCalled()
  sdk.setCloudStorage.mockRejectedValueOnce(new Error('offline'))
  const denied = createToyStorage()
  await denied.load()
  denied.saveLast(id)
  await denied.flush()
  expect(denied.status).toBe('local')
  expect(cloud).toEqual({})
  const first = createToyStorage()
  await first.load()
  expect(first.status).toBe('cloud')
  expect(cloud).toEqual({ owner_v1: expect.any(String) })
  expect(first.last).toBeUndefined()
  first.saveLast('F9_ASDS')
  await first.flush()
  expect(cloud.last).toBe(record('F9_ASDS'))
})

it('首次写入归属标记后必须确认仍在原账号，失效后注册监听器也能收到提示', async () => {
  delete cloud.owner_v1
  sdk.getCloudStorage.mockResolvedValueOnce({ last: record(id) }).mockResolvedValueOnce({ owner_v1: 'account-b' })
  const store = createToyStorage()
  await store.load()
  const expired = vi.fn()
  store.onExpired(expired)
  expect(expired).toHaveBeenCalledOnce()
  expect(store.status).toBe('expired')
  expect(store.last).toBeUndefined()
})

it('私有账号在写入中登出后冻结读写，页面残留的参数不会落入访客区', async () => {
  cloud.cfg_F9_RTLS = record({ windSpeed: 9 })
  cloud.replay_TW2 = record(replay)
  cloud.prefs = record({ volume: 0.9 })
  const store = createToyStorage()
  await store.load()
  const expired = vi.fn()
  store.onExpired(expired)
  const oldConfig = store.getDraft(id, base)
  sdk.setCloudStorage.mockRejectedValueOnce({ type: 'not_logged_in' })
  store.saveLast(id)
  await store.flush()
  expect(store.status).toBe('expired')
  expect(expired).toHaveBeenCalledOnce()
  store.saveDraft(id, { ...oldConfig, payloadMass: 13900 }, base, oldConfig)
  store.saveReplay(replay)
  store.saveLast(id)
  store.savePrefs({ volume: 0.3 })
  await store.load()
  await store.flush()
  expect(store.drafts).toEqual([])
  expect(store.prefs).toEqual({})
  expect(store.last).toBeUndefined()
  expect(store.replay).toBeUndefined()
  expect(store.getDraft(id, base)).toEqual(base)
  expect(localStorage.length).toBe(0)
})

it('切换账号后同时阻止覆盖和删除，恢复前台与待写批次共用一次归属核验', async () => {
  cloud.cfg_F9_RTLS = record({ windSpeed: 18 })
  const store = createToyStorage()
  await store.load()
  store.resetDraft(id)
  store.saveLast(id)
  cloud.owner_v1 = 'account-b'
  cloud.cfg_F9_RTLS = record({ windSpeed: 4 })
  await Promise.all([store.flush(), store.checkOwner(), store.checkOwner()])
  expect(sdk.getCloudStorage).toHaveBeenCalledTimes(2)
  expect(sdk.setCloudStorage).not.toHaveBeenCalled()
  expect(sdk.removeCloudStorage).not.toHaveBeenCalled()
  expect(store.status).toBe('expired')
  expect(store.drafts).toEqual([])
  expect(cloud.cfg_F9_RTLS).toEqual(record({ windSpeed: 4 }))
})

it('归属核验遭遇断网时禁止上传并退避，重试前再次核验', async () => {
  const store = createToyStorage()
  await store.load()
  store.saveLast(id)
  sdk.getCloudStorage.mockRejectedValueOnce(new Error('offline'))
  await store.flush()
  expect(store.status).toBe('unsynced')
  expect(sdk.setCloudStorage).not.toHaveBeenCalled()
  sdk.getCloudStorage.mockRejectedValueOnce({ type: 'not_logged_in' })
  await vi.advanceTimersByTimeAsync(1000)
  expect(store.status).toBe('expired')
  expect(sdk.setCloudStorage).not.toHaveBeenCalled()
})

it('同一设备切换账号，超长布障各自恢复，失败的云写不会提前覆盖上一份本机副本', async () => {
  const mars = defaultMarsConfig()
  const obstacles = (x: number) => Array.from({ length: 17 }, (_, i) => ({
    id: 'rock-' + i, kind: 'BOULDER' as const, radiusM: 1, x: x + i, y: 1, heightM: 1,
  }))
  const a = createToyStorage()
  await a.load()
  a.saveDraft(mars.profile, { ...mars, customObstacles: obstacles(1) }, mars)
  await a.flush()
  const key = 'cfg_' + mars.profile
  const original = cloud[key]
  a.saveDraft(mars.profile, { ...mars, customObstacles: obstacles(3) }, mars)
  sdk.setCloudStorage.mockRejectedValueOnce(new Error('offline'))
  await a.flush()
  cloud.owner_v1 = 'account-b'
  delete cloud[key]
  const b = createToyStorage()
  await b.load()
  b.saveDraft(mars.profile, { ...mars, customObstacles: obstacles(2) }, mars)
  await b.flush()
  cloud.owner_v1 = 'account-a'
  cloud[key] = original
  const restored = createToyStorage()
  await restored.load()
  expect(restored.getDraft(mars.profile, mars).customObstacles).toEqual(obstacles(1))
})
