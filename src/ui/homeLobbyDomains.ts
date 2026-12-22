import change4Thumbnail from '@/assets/vehicles/change4.svg'
import change5Thumbnail from '@/assets/vehicles/change5.svg'
import tianwen1Thumbnail from '@/assets/vehicles/tianwen1.svg'
import tianwen2Thumbnail from '@/assets/vehicles/tianwen2.svg'
import type { LobbyRecovery } from '@/app/missionModules'
import type { AsteroidProfileId } from '@/core/asteroid/types'
import { SKIP_REENTRY_PROFILE } from '@/app/viewState'
import { lunarVehicleOfProfile } from '@/core/lunar/lunarVehicles'
import { TIANWEN1_SPEC, UTOPIA_LZ } from '@/core/mars/tianwen1Spec'
import type { MarsProfileId } from '@/core/mars/types'
import type { SkipReentryConfig } from '@/core/reentry/types'
import { LUNAR_PROFILES, type LunarProfileId, type LunarSimConfig } from '@/core/lunar/types'
import type { BilingualText } from '@/i18n'
import type { MissionDomain } from '@/types'
import type { CountryCode } from './countryFlag'

export type ReadyLobbyDomain = MissionDomain
export type LobbyFilter = 'all' | LobbyRecovery

export interface HangarVehicle {
  id: string
  name: BilingualText
  manufacturer: { country: CountryCode; name: BilingualText }
  artwork: { src: string }
  annotation: BilingualText
}

const CNSA = { country: 'CN', name: ['国家航天局 / 航天科技', 'CNSA / CASC'] } as const
export const ASTEROID_VEHICLE = {
  id: 'TIANWEN2',
  name: ['天问二号', 'Tianwen-2'],
  manufacturer: CNSA,
  artwork: { src: tianwen2Thumbnail },
  annotation: ['3 剖面', '3 profiles'],
  summary: ['翼展 15 m · 16 台化学推力器 · 6-DOF 随动', '15 m span · 16 thrusters · 6-DOF co-rotation'],
  site: ['小行星 2016 HO3 (Kamoʻoalewa)', 'Asteroid 2016 HO3 (Kamoʻoalewa)'],
  coordinates: ['29.8 × 19.6 × 13.5 m · 自旋 49.7 min', '29.8 × 19.6 × 13.5 m · Spin 49.7 min'],
} as const satisfies HangarVehicle & { summary: BilingualText; site: BilingualText; coordinates: BilingualText }

export const ASTEROID_PROFILES = [
  { id: 'TW2_SAMPLING', label: ['34 m 实采', '34 m Sampling'],
    target: (grams: number): BilingualText => [
      `34 m 悬停对准 · 随动垂降压紧采样 ≥${grams} g`,
      `Align at 34 m · Co-rotate and sample ≥${grams} g`,
    ] },
  { id: 'TW2_REHEARSAL_300M', label: ['300 m 演练', '300 m Rehearsal'],
    target: (): BilingualText => ['300 m → 100 m → 34 m → 3.6 m 折返复飞', '300 m → 100 m → 34 m → Turn at 3.6 m'] },
  { id: 'TW2_REHEARSAL_REPLAY', label: import.meta.env.MODE === 'toy' ? ['4h 三维复盘', '4h 3D Replay'] : ['4h 实拍复盘', '4h Replay'],
    target: (): BilingualText => ['2026-11-20 · 548 帧实拍反演全程复盘', '2026-11-20 · Replay from 548 reconstructed frames'] },
] as const satisfies readonly { id: AsteroidProfileId; label: BilingualText; target(grams: number): BilingualText }[]

export type LunarLobbyConfig = LunarSimConfig | { profile: typeof SKIP_REENTRY_PROFILE; reentry: SkipReentryConfig }
export const LUNAR_LOBBY_PROFILES = [...LUNAR_PROFILES, SKIP_REENTRY_PROFILE] as const
export function lobbyVehicleOfProfile(profile: LunarLobbyConfig['profile']) {
  return profile === SKIP_REENTRY_PROFILE ? 'CHANGE5' : lunarVehicleOfProfile(profile)
}

const lunarDetails: Record<LunarProfileId, {
  label: BilingualText; description: BilingualText; propellantRangeKg: readonly [number, number]
}> = {
  CE5_FULL_MISSION: {
    label: ['200 km 全流程采样返回', '200 km Full Sample Return'],
    description: ['吕姆克山着陆 → 表钻采样 → 月面起飞 → 环月交会对接与样品转移',
      'Mons Rümker landing → sampling → ascent → orbital docking and sample transfer'],
    propellantRangeKg: [1900, 2100],
  },
  CE5_ORBITAL_RENDEZVOUS: {
    label: ['环月交会对接 · 抱爪捕获', 'Lunar Orbit Rendezvous'],
    description: ['自主逼近 → 21 s 三抱爪捕获 → 626 mm 样品转移', 'Approach → 21 s claw capture → 626 mm sample transfer'],
    propellantRangeKg: [25, 25],
  },
  CE5_SURFACE_ASCENT: {
    label: ['月面起飞与入轨', 'Lunar Surface Ascent'],
    description: ['3000 N 无塔架起飞 → 垂直调平 → 程序转弯 → 15 × 180 km 入轨',
      '3000 N liftoff → leveling → pitch turn → 15 × 180 km orbit'],
    propellantRangeKg: [360, 420],
  },
  CE5_LUNAR_DESCENT: {
    label: ['200 km 吕姆克山着陆', '200 km Mons Rümker Landing'],
    description: ['200 km 环月降轨 → 15 km 主减速 → 吕姆克山避障着陆 → 表钻双采样与展旗',
      '200 km orbit → braking at 15 km → Mons Rümker landing → sampling and flag deployment'],
    propellantRangeKg: [1900, 2100],
  },
  CE4_ORBITAL_DESCENT: {
    label: ['100 km 环月降轨', '100 km Orbital Descent'],
    description: ['100 km 圆轨 → 远月点降轨 → 椭圆轨滑行 → 15 km 主减速 → 软着陆',
      '100 km orbit → deorbit burn → transfer coast → braking at 15 km → soft landing'],
    propellantRangeKg: [1300, 1520],
  },
  CE4_ELLIPTICAL_APPROACH: {
    label: ['椭圆轨末段进近', 'Elliptical Approach'],
    description: ['近月点前 240 s → 调姿 → 15 km 主减速 → 避障软着陆',
      '240 s to perilune → reorientation → braking at 15 km → hazard avoidance and landing'],
    propellantRangeKg: [1280, 1500],
  },
  CE4_HOVER_HDA: {
    label: ['200 m 悬停避障', '200 m Hover HDA'],
    description: ['100 m 激光避障 → 4 m 关机 → 四腿触地', '100 m LiDAR avoidance → 4 m engine cutoff → four-leg touchdown'],
    propellantRangeKg: [35, 200],
  },
  CE4_FULL_DESCENT: {
    label: ['15 km 动力下降', '15 km Powered Descent'],
    description: ['主减速 → 2 km 光学粗避障 → 100 m 激光精避障 → 软着陆',
      'Main braking → 2 km optical avoidance → 100 m LiDAR avoidance → soft landing'],
    propellantRangeKg: [1280, 1500],
  },
}

export const LUNAR_PROFILE_DETAILS: typeof lunarDetails & {
  [SKIP_REENTRY_PROFILE]: { label: BilingualText; description: BilingualText }
} = {
  ...lunarDetails,
  [SKIP_REENTRY_PROFILE]: {
    label: ['半弹道跳跃式再入 · 四子王旗', 'Skip Reentry · Siziwang'],
    description: ['轨返分离 → 两次再入 → 四子王旗伞降回收', 'Separation → double entry → parachute recovery at Siziwang'],
  },
} as const

export const LUNAR_VEHICLE = {
  id: 'CHANGE4',
  name: ['嫦娥四号着陆器', "Chang'e-4 Lander"],
  manufacturer: CNSA,
  artwork: { src: change4Thumbnail },
  annotation: ['4 剖面', '4 profiles'],
  site: ['月球背面 · 冯·卡门撞击坑', 'Lunar far side · Von Kármán Crater'],
  coordinates: '45.444°S · 177.599°E',
  specs: [
    [['月面干重', 'Dry mass'], '1,340 kg'],
    [['变推力主发', 'Throttleable engine'], '1,500–7,500 N'],
    [['激光 / 光学视场', 'LiDAR / optical FOV'], '30° / 20°'],
    [['四腿缓冲行程', 'Leg stroke'], '25 cm'],
  ],
  summary: ['7500 N 变推力 · 激光扫描 · 四腿缓冲', '7500 N deep throttle · LiDAR · Four-leg touchdown'],
} as const

const CHANGE5_VEHICLE = {
  id: 'CHANGE5',
  name: ['嫦娥五号着上组合体', "Chang'e-5 Stack"],
  manufacturer: CNSA,
  artwork: { src: change5Thumbnail },
  annotation: ['5 剖面', '5 profiles'],
  site: ['风暴洋北部 · 吕姆克山北（天船基地）', 'North of Mons Rümker · Statio Tianchuan'],
  coordinates: '43.058°N · 51.916°W',
  specs: [
    [['干重（含上升器）', 'Dry mass incl. ascender'], '1,780 kg'],
    [['变推力主发', 'Throttleable engine'], '1,500–7,500 N'],
    [['起飞倾角上限', 'Pad tilt limit'], '8°'],
    [['四腿缓冲行程', 'Leg stroke'], '28 cm'],
  ],
  summary: ['5 剖面 · 吕姆克山采样 → 四子王旗返回', '5 profiles · Mons Rümker → Siziwang return'],
} as const

export const LUNAR_VEHICLES = { CHANGE4: LUNAR_VEHICLE, CHANGE5: CHANGE5_VEHICLE }

export const MARS_PROFILE_DETAILS: Record<MarsProfileId, { label: BilingualText; description: BilingualText }> = {
  TW1_FULL_EDL: {
    label: ['125 km 恐怖 9 分钟', '125 km Full EDL'],
    description: ['升力进入 → 穿越等离子体区 → 超音速开伞 → 避障着陆 → 祝融号驶离',
      'Lifting entry → plasma sheath → supersonic chute → hazard avoidance → Zhurong egress'],
  },
  TW1_ORBIT_SEP: {
    label: ['停泊降轨 · 两器分离', 'Orbit Separation'],
    description: ['器舱分离 → 环绕器抬轨中继 → 125 km 进入 → 着陆巡视',
      'Separation → orbiter relay burn → 125 km entry → landing and egress'],
  },
  TW1_CHUTE_TO_LAND: {
    label: ['配平翼与开伞末段', 'Trim Wing & Chute'],
    description: ['20.80 km · Ma 3.41 → 展翼开伞 → 抛大底 → 展腿 → 抛背罩 → 点火',
      '20.80 km · Mach 3.41 → trim and chute → shield off → legs → backshell off → ignition'],
  },
  TW1_HOVER_HDA: {
    label: ['100 m 悬停避障', '100 m Hover HDA'],
    description: ['200 m 进近 → 100 m 激光扫描选址 → 四腿触地 → 祝融号驶离',
      '200 m approach → 100 m LiDAR site selection → touchdown → Zhurong egress'],
  },
}
export const MARS_LOBBY_PROFILES = Object.keys(MARS_PROFILE_DETAILS) as MarsProfileId[]
export const MARS_VEHICLE = {
  id: 'TIANWEN1',
  name: ['天问一号 · 祝融号', 'Tianwen-1 / Zhurong'],
  manufacturer: CNSA,
  artwork: { src: tianwen1Thumbnail },
  annotation: ['4 剖面', '4 profiles'],
  site: ['火星 · 乌托邦平原南部', 'Mars · Southern Utopia Planitia'],
  coordinates: `${UTOPIA_LZ.latitude}°N · ${UTOPIA_LZ.longitude}°E`,
  specs: [
    [['进入舱总质量', 'Entry mass'], `${TIANWEN1_SPEC.entryMassKg.toLocaleString('en-US')} kg`],
    [['超音速伞直径', 'Chute diameter'], `${TIANWEN1_SPEC.chute.diameterM} m`],
    [['主机调节段 / 定推段', 'Variable / fixed thrust'], `${TIANWEN1_SPEC.mainEngine.minN}–${TIANWEN1_SPEC.mainEngine.throttleMaxN} / ${TIANWEN1_SPEC.mainEngine.maxN} N`],
    [['祝融号质量', 'Zhurong mass'], `${TIANWEN1_SPEC.roverMassKg} kg`],
  ],
  summary: ['1,285 kg 进入舱 · 16 m 超音速伞 · 7500 N 变推力', '1,285 kg entry · 16 m DGB chute · 7500 N engine'],
} as const

export const LOBBY_FILTERS = [
  ['all', ['全部', 'All']],
  ['land', ['陆地', 'Land']],
  ['sea', ['海上', 'Sea']],
  ['catch', ['捕获', 'Catch']],
  ['suborbital', ['亚轨道', 'Suborbital']],
] as const satisfies readonly [LobbyFilter, BilingualText][]

export const LOBBY_DOMAINS = {
  EARTH_ROCKET: {
    status: 'ready', accent: '#ff8a3d',
    label: ['地球', 'Earth'], heading: ['地球 · 火箭回收', 'Earth · Rocket Recovery'],
    icon: '<circle cx="12" cy="12" r="9"/><path d="M3.6 9h16.8M3.6 15h16.8M12 3a13 13 0 0 0 0 18M12 3a13 13 0 0 1 0 18"/>',
  },
  LUNAR_LANDING: {
    status: 'ready', accent: '#c8d6e8',
    label: ['月球', 'Moon'], heading: ['月球 · 动力软着陆', 'Moon · Powered Descent'],
    icon: '<path d="M20.5 14.5a8.5 8.5 0 1 1-11-11 6.8 6.8 0 0 0 11 11Z"/>',
    roadmap: [
      ['7500 N 深度变推力主发动机（20%–100%）', '7500 N deep-throttling main engine (20%–100%)'],
      ['100 m 悬停激光三维扫描避障（HDA）', '100 m hover LiDAR hazard detection and avoidance (HDA)'],
      ['4 m 关机自由落体缓冲', '4 m engine cutoff and cushioned touchdown'],
    ],
    vehicles: [LUNAR_VEHICLE, CHANGE5_VEHICLE] as const,
  },
  MARS_EDL: {
    status: 'ready', accent: '#e47244',
    label: ['火星', 'Mars'], heading: ['火星 · 进入、下降与着陆', 'Mars · Entry, Descent & Landing'],
    icon: '<circle cx="12" cy="12" r="8.5"/><path d="M5.5 8.5c3.5 1.8 9.5 1.8 13 0m-12.3 7.3c3.2-1.4 8.4-1.4 11.6 0"/>',
    vehicles: [MARS_VEHICLE],
  },
  ASTEROID_SAMPLING: {
    status: 'ready', accent: '#e5ad54',
    label: ['小行星', 'Asteroid'], heading: ['小行星 · 附着采样', 'Asteroid · Touch-and-Go'],
    icon: '<path d="m6 5 9-2 6 6-3 9-8 3-6-6z"/><circle cx="11" cy="10" r="1.6"/><circle cx="15" cy="14" r="1"/>',
    brief: [
      ['非主轴翻滚小行星 2016 HO3（29.8 × 19.6 × 13.5 m）。', '2016 HO3 tumbles off-axis (29.8 × 19.6 × 13.5 m).'],
      ['进动 27.8 min、自旋 49.7 min，支持 6-DOF 随动闭环。', '27.8 min precession, 49.7 min spin and 6-DOF co-rotating guidance.'],
    ],
  },
} as const satisfies Record<MissionDomain, {
  status: 'ready'
  accent: string
  label: BilingualText
  heading: BilingualText
  icon: string
  brief?: readonly BilingualText[]
  roadmap?: readonly BilingualText[]
  vehicles?: readonly HangarVehicle[]
}>

export const VISIBLE_LOBBY_DOMAINS = Object.keys(LOBBY_DOMAINS) as ReadyLobbyDomain[]
