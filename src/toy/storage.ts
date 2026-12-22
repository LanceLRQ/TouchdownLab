import { missionLobbyModel } from '@/app/missionModules'
import { isAsteroidProfile, isLunarProfile, isMarsProfile, isSkipReentryProfile, type RoutedMission } from '@/app/viewState'
import { HO3_REHEARSAL_DURATION_S } from '@/core/asteroid/ho3RehearsalData'
import type { AsteroidSimConfig } from '@/core/asteroid/types'
import { LUNAR_HDA_STRATEGIES, LUNAR_TERRAIN_PRESETS, type LunarSimConfig } from '@/core/lunar/types'
import { MARS_TERRAIN_PRESETS, TIANWEN1_SPEC } from '@/core/mars/tianwen1Spec'
import type { MarsSimConfig } from '@/core/mars/types'
import type { SkipReentryConfig } from '@/core/reentry/types'
import type { Locale } from '@/i18n'
import type { AsteroidCameraMode } from '@/render/asteroid/asteroidCameras'
import type { SimConfig } from '@/types'
import { ASTEROID_CAMERAS } from '@/ui/asteroidUi'
import { LUNAR_PROFILE_DETAILS } from '@/ui/homeLobbyDomains'
import { MISSIONS } from '@/vehicle/missions'
import { getToy } from './sdk'

export interface ToyPrefs { locale: Locale; muted: boolean; volume: number; night: boolean }
export interface ToyReplay { t: number; cam: AsteroidCameraMode; rate: number }

type Fields = Record<string, unknown>
type Draft = SimConfig | AsteroidSimConfig | LunarSimConfig | MarsSimConfig | SkipReentryConfig
const isObject = (v: unknown): v is Fields => typeof v === 'object' && v !== null && !Array.isArray(v)
const inRange = (v: unknown, min: number, max: number): v is number =>
  typeof v === 'number' && v >= min && v <= max && Number.isFinite(v)

function isMission(value: unknown): value is RoutedMission {
  return typeof value === 'string' && (MISSIONS.some(id => id === value) || isAsteroidProfile(value)
    || isMarsProfile(value) || isLunarProfile(value) || isSkipReentryProfile(value))
}

export function isReplayCamera(value: unknown): value is AsteroidCameraMode {
  return ASTEROID_CAMERAS.some(([id]) => id === value)
}

function preferences(data: Fields): Partial<ToyPrefs> {
  const prefs: Partial<ToyPrefs> = {}
  if (data.locale === 'zh' || data.locale === 'en') prefs.locale = data.locale
  if (typeof data.night === 'boolean') prefs.night = data.night
  if (typeof data.muted === 'boolean') prefs.muted = data.muted
  if (inRange(data.volume, 0, 1)) prefs.volume = data.volume
  return prefs
}

// 地球任务只持久化整备面板字段，沿用面板的量纲、范围及对 gains / entryInterface 的更新。
function earthFields(config: SimConfig) {
  return missionLobbyModel(config).groups.flatMap(group => group.fields)
}

function draftValues(config: Draft): Fields {
  if (!('vehicle' in config)) return { ...config }
  const fields: Fields = {}
  for (const field of earthFields(config)) {
    if (field.kind !== 'solve') fields[field.id] = field.value
  }
  return fields
}

function applyEarthDraft(defaults: SimConfig, data: Fields) {
  const config = { ...defaults }
  for (const id of Object.keys(data)) {
    const field = earthFields(config).find(f => f.id === id)
    const value = data[id]
    if (!field || field.kind === 'solve') continue
    if (field.kind === 'toggle') {
      if (typeof value === 'boolean') Object.assign(config, field.patch(value))
    } else if (field.kind === 'text') {
      if (typeof value === 'string') Object.assign(config, field.patch(value))
    } else if (typeof value === 'number' && (field.kind === 'select'
      ? field.options.some(option => option.value === value)
      : inRange(value, field.min ?? -Infinity, field.max ?? Infinity))) {
      Object.assign(config, field.patch(value))
    }
  }
  return config
}

const ranges: Record<string, readonly [number, number]> = {
  lidarNoiseSigmaM: [0, 0.3], padTiltDeg: [0, 15], ascentThrustBiasPct: [-5, 5],
  rendezvousLateralOffsetM: [0, 15], rendezvousAttitudeOffsetDeg: [0, 15],
  densityScale: [0.75, 1.25], windDirDeg: [0, 360], dustOpacity: [0.1, 1], ldScale: [0.8, 1.2],
  thrustScale: [0.8, 1.2], srpScale: [0, 2], tumbleEstimateErrorPct: [-60, 60], siteLateralOffsetM: [-3, 3],
  boomStiffnessNm: [0, Infinity], boomDampingNsM: [0, Infinity], surfaceFriction: [0, Infinity], targetSampleMassG: [1, Infinity],
}

function validField(id: RoutedMission, name: string, value: unknown) {
  switch (name) {
    case 'seed': return inRange(value, 0, 0xffffffff) && Number.isInteger(value)
    case 'manualSitePick': case 'manualEdlGates': case 'srpEnabled': case 'abortEnabled': case 'pwpfEnabled':
      return typeof value === 'boolean'
    case 'strategy': return (isMarsProfile(id) ? ['SAFETY_MARGIN', 'MINIMUM_FUEL', 'FOOTPAD_AWARE', 'CONSERVATIVE_CENTER']
      : LUNAR_HDA_STRATEGIES).some(option => option === value)
    case 'terrainPreset': return (isMarsProfile(id) ? MARS_TERRAIN_PRESETS : LUNAR_TERRAIN_PRESETS).some(option => option === value)
    case 'rendezvousStartM': return value === 100 || value === 5000
    case 'ascentGuidance': return value === 'EXPLICIT_ADAPTIVE' || value === 'OPEN_LOOP_PITCH'
    case 'startMode': return value === 'SEPARATION_5000KM' || value === 'ENTRY_120KM'
    case 'guidanceMode': return value === 'SKIP_REENTRY' || value === 'DIRECT_BALLISTIC'
    case 'entryFpaOffsetDeg': return isMarsProfile(id) ? inRange(value, -2, 2) : inRange(value, -1.8, 1.2)
    case 'windSpeedMps': return inRange(value, 0, isMarsProfile(id) ? 28 : 15)
    case 'initialPropellantKg': return isLunarProfile(id) ? inRange(value, ...LUNAR_PROFILE_DETAILS[id].propellantRangeKg)
      : isMarsProfile(id) && inRange(value, 0, TIANWEN1_SPEC.propellantKg)
    case 'customObstacles': return Array.isArray(value) && value.every(o => isObject(o) && typeof o.id === 'string'
      && (o.kind === 'BOULDER' || o.kind === 'CRATER' || o.kind === 'SLOPE_PATCH')
      && [o.x, o.y, o.radiusM, o.heightM, o.azimuthRad ?? (isMarsProfile(id) ? 0 : NaN)].every(Number.isFinite)
      && Number(o.radiusM) > 0)
    default: return Object.hasOwn(ranges, name) && inRange(value, ...ranges[name])
  }
}

function parse(text: string | null): Fields {
  if (!text) return {}
  try {
    const parsed = JSON.parse(text)
    return isObject(parsed) ? parsed : {}
  } catch { return {} }
}

export function createToyStorage() {
  const sdk = getToy()
  const prefix = 'tdl-toy:' + globalThis.location?.pathname.replace(/index\.html$/, '') + ':'
  const guest = prefix + 'guest'
  const pending = new Set<string>()
  const oversized = new Set<string>()
  let rows: Fields = {}
  let mode: 'loading' | 'local' | 'cloud' = sdk ? 'loading' : 'local'
  let limited = false
  let unsynced = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let writing = false, retries = 0

  function read(key: string) {
    try { return parse(globalThis.localStorage?.getItem(key)) } catch { return {} }
  }
  function write(key: string, data: Fields) {
    try { globalThis.localStorage.setItem(key, JSON.stringify(data)) } catch { unsynced = true }
  }

  // 访客缓存永不自动上传。SDK 可用时先等账号范围内的云读取，不能借用上一账号的数据。
  if (!sdk) rows = read(guest)
  function queue(delay = 800) {
    clearTimeout(timer)
    timer = setTimeout(() => { timer = undefined; void flush() }, delay)
  }
  function put(key: string, data?: unknown) {
    if (JSON.stringify(rows[key]) === JSON.stringify(data)) return
    if (data === undefined) delete rows[key]
    else rows[key] = data
    if (mode === 'local') return write(guest, rows)
    pending.add(key)
    if (mode === 'cloud' && !retries) queue()
  }

  async function load(): Promise<void> {
    if (!sdk) return
    let incoming: Fields = {}
    try {
      if (await sdk.isSupport('getCloudStorage') && await sdk.isSupport('setCloudStorage')
        && await sdk.isSupport('removeCloudStorage')) {
        const cloud = await sdk.getCloudStorage()
        for (const [key, text] of Object.entries(cloud)) {
          if (key !== 'prefs' && key !== 'last' && key !== 'replay_TW2' && !(key.startsWith('cfg_') && isMission(key.slice(4)))) continue
          const row = parse(text)
          if (row.v !== 1) continue
          if (row.localAt) {
            oversized.add(key)
            const local = read(prefix + key)
            if (local.localAt === row.localAt) incoming[key] = local.data
          } else incoming[key] = row.data
        }
        mode = 'cloud'
        retries = 0
        limited = false
      }
    } catch (error) {
      limited = isObject(error) && error.code === 307044
      if (limited && retries < 3) {
        await new Promise(resolve => setTimeout(resolve, 1000 * 2 ** retries++))
        return load()
      }
    }
    if (mode !== 'cloud') {
      mode = 'local'
      incoming = read(guest)
    }
    if (isObject(incoming.prefs) && isObject(rows.prefs)) rows.prefs = { ...incoming.prefs, ...rows.prefs }
    for (const [key, data] of Object.entries(incoming)) if (!pending.has(key)) rows[key] = data
    if (pending.size) {
      if (mode === 'local') write(guest, rows)
      else await flush()
    }
  }

  async function flush() {
    if (!pending.size || writing || !sdk || mode !== 'cloud' || (timer && retries)) return
    clearTimeout(timer)
    const set: Record<string, string> = {}, remove: string[] = []
    for (const key of pending) {
      oversized.delete(key)
      if (!(key in rows)) { remove.push(key); continue }
      const record = { v: 1, data: rows[key] }
      const text = JSON.stringify(record)
      if (new TextEncoder().encode(text).length <= 1024) set[key] = text
      else {
        // 超长手工布障只存本机，另一台设备不能加载失去布障条件的草稿。
        oversized.add(key)
        const localAt = Date.now()
        write(prefix + key, { localAt, data: record.data })
        set[key] = JSON.stringify({ v: 1, localAt })
      }
    }
    const batch = [...pending]
    pending.clear()
    writing = true
    try {
      if (Object.keys(set).length) await sdk.setCloudStorage(set)
      if (remove.length) await sdk.removeCloudStorage(remove)
      if (!oversized.size) unsynced = false
      limited = false
      retries = 0
      if (pending.size) queue()
    } catch (error) {
      for (const key of batch) pending.add(key)
      limited = isObject(error) && error.code === 307044
      if (isObject(error) && error.type === 'not_logged_in') {
        pending.clear()
        oversized.clear()
        rows = read(guest)
        mode = 'local'
        unsynced = false
      } else {
        unsynced = true
        if (retries < 3) queue(1000 * 2 ** retries++)
        else retries = 0
      }
    } finally { writing = false }
  }

  const prefs = () => preferences(isObject(rows.prefs) ? rows.prefs : {})
  return {
    load, flush,
    get status(): 'cloud' | 'local' | 'limited' | 'oversize' | 'unsynced' | 'loading' {
      if (limited) return 'limited'
      if (unsynced) return 'unsynced'
      return oversized.size ? 'oversize' : mode
    },
    get prefs() { return prefs() },
    get last() { return isMission(rows.last) ? rows.last : undefined },
    get replay(): ToyReplay | undefined {
      const r = rows.replay_TW2
      if (isObject(r) && inRange(r.t, 0, HO3_REHEARSAL_DURATION_S) && isReplayCamera(r.cam) && inRange(r.rate, 0.25, 512)) {
        return { t: r.t, cam: r.cam, rate: r.rate }
      }
    },
    get drafts() {
      return Object.keys(rows).filter(k => k.startsWith('cfg_') && isObject(rows[k])).map(k => k.slice(4)).filter(isMission)
    },
    savePrefs(patch: Partial<ToyPrefs>) { put('prefs', preferences({ ...prefs(), ...patch })) },
    saveLast(id: RoutedMission) { put('last', id) },
    saveReplay(replay: ToyReplay) { put('replay_TW2', replay) },
    getDraft<T extends Draft>(id: RoutedMission, defaults: T): T {
      const data = rows['cfg_' + id]
      if (!isObject(data)) return defaults
      if ('vehicle' in defaults) return applyEarthDraft(defaults, data) as T
      const result = { ...defaults }
      for (const [name, value] of Object.entries(data)) {
        if ((Object.hasOwn(defaults, name) || name === 'manualSitePick' && isLunarProfile(id)) && validField(id, name, value)) {
          Object.assign(result, { [name]: value })
        }
      }
      return result
    },
    saveDraft<T extends Draft>(id: RoutedMission, config: T, defaults: T) {
      const base = draftValues(defaults)
      const patch = Object.fromEntries(Object.entries(draftValues(config)).filter(([name, value]) =>
        name !== 'timeScale' && name !== 'profile' && JSON.stringify(value) !== JSON.stringify(base[name])))
      put('cfg_' + id, Object.keys(patch).length ? patch : undefined)
    },
    resetDraft(id: RoutedMission) {
      const key = 'cfg_' + id
      // 用户在首次云读返回前按「恢复默认」也应清除旧值。
      if (mode === 'loading') pending.add(key)
      put(key)
    },
  }
}
