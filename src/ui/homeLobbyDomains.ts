import change4Thumbnail from '@/assets/vehicles/change4.svg'
import change5Thumbnail from '@/assets/vehicles/change5.svg'
import tianwen2Thumbnail from '@/assets/vehicles/tianwen2.svg'
import type { LobbyRecovery } from '@/app/missionModules'
import type { AsteroidProfileId } from '@/core/asteroid/types'
import { SKIP_REENTRY_PROFILE } from '@/app/viewState'
import { lunarVehicleOfProfile } from '@/core/lunar/lunarVehicles'
import type { SkipReentryConfig } from '@/core/reentry/types'
import { LUNAR_PROFILES, type LunarProfileId, type LunarSimConfig } from '@/core/lunar/types'
import type { BilingualText } from '@/i18n'
import type { MissionDomain } from '@/types'
import type { CountryCode } from './countryFlag'

export type ReadyLobbyDomain = Extract<MissionDomain, 'EARTH_ROCKET' | 'ASTEROID_SAMPLING' | 'LUNAR_LANDING'>
export type UpcomingLobbyDomain = Exclude<MissionDomain, ReadyLobbyDomain>
export type LobbyFilter = 'all' | LobbyRecovery

export interface HangarVehicle {
  id: string
  name: BilingualText
  manufacturer: { country: CountryCode; name: BilingualText }
  artwork: { src: string } | { silhouette: string }
  annotation: BilingualText
}

interface PlannedVehicle extends HangarVehicle {
  artwork: { silhouette: string }
  summary: BilingualText
  site: BilingualText
  coordinates: string
  profile: BilingualText
  target: BilingualText
}

const CNSA = { country: 'CN', name: ['国家航天局 / 航天科技', 'CNSA / CASC'] } as const
export const PLANNED = ['规划中', 'Planned'] as const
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
  { id: 'TW2_REHEARSAL_REPLAY', label: ['4h 实拍复盘', '4h Replay'],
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
  ASTEROID_SAMPLING: {
    status: 'ready', accent: '#e5ad54',
    label: ['小行星', 'Asteroid'], heading: ['小行星 · 附着采样', 'Asteroid · Touch-and-Go'],
    icon: '<path d="m6 5 9-2 6 6-3 9-8 3-6-6z"/><circle cx="11" cy="10" r="1.6"/><circle cx="15" cy="14" r="1"/>',
    brief: [
      ['非主轴翻滚小行星 2016 HO3（29.8 × 19.6 × 13.5 m）。', '2016 HO3 tumbles off-axis (29.8 × 19.6 × 13.5 m).'],
      ['进动 27.8 min、自旋 49.7 min，支持 6-DOF 随动闭环。', '27.8 min precession, 49.7 min spin and 6-DOF co-rotating guidance.'],
    ],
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
    status: 'upcoming', accent: '#e47244',
    label: ['火星', 'Mars'], heading: ['火星 · 黑色 9 分钟 EDL', 'Mars · Entry, Descent & Landing'],
    icon: '<circle cx="12" cy="12" r="8.5"/><path d="M5.5 8.5c3.5 1.8 9.5 1.8 13 0m-12.3 7.3c3.2-1.4 8.4-1.4 11.6 0"/>',
    roadmap: [
      ['125 km 火星稀薄大气配平翼升力进入', '125 km lifting entry with a trim wing'],
      ['16 m 超音速盘缝带伞与防热大底分离', '16 m supersonic disk-gap-band chute and heat shield separation'],
      ['7500 N 动力减速与 100 m 悬停激光避障', '7500 N powered descent and 100 m hover hazard avoidance'],
    ],
    vehicles: [
      {
        id: 'TIANWEN1', name: ['天问一号着陆巡视器', 'Tianwen-1 / Zhurong'], manufacturer: CNSA, annotation: PLANNED,
        site: ['火星 · 乌托邦平原南部', 'Mars · Southern Utopia Planitia'], coordinates: '25.066°N 109.925°E · 3.71 m/s²',
        summary: ['1.3 t 进入舱 · 16 m 超音速伞 · 7500 N 变推力', '1.3 t entry · 16 m DGB chute · 7500 N'],
        profile: ['125 km 全流程 EDL', '125 km full EDL'],
        target: ['气动进入 → 开伞 → 抛背罩 → 100 m 避障着陆', 'Entry → Chute → Backshell separation → 100 m HDA'],
        artwork: { silhouette: `<path d="m34 85-18 26m70-26 18 26M47 86l-12 28m38-28 12 28" fill="none" stroke="#c3ccd6" stroke-width="3" stroke-linecap="round"/>
          <path d="M10 112h12m76 0h12m-80 3h10m40 0h10" fill="none" stroke="#a4a9ba" stroke-width="4" stroke-linecap="round"/>
          <path d="M28 66h64L82 87H38z" fill="#b3a8a3" stroke="#faf1e6"/>
          <path d="M29 67h62l-3 6H32z" fill="#e0d5cb"/>
          <rect x="44" y="45" width="32" height="21" rx="2" fill="#cba04d" stroke="#f7dc9b"/>
          <path d="M17 49h25v12H17zm61 0h25v12H78z" fill="#2a4667" stroke="#8ab5e4"/>
          <path d="M60 45V29m-6 0h12" fill="none" stroke="#eef3f8" stroke-width="2.4" stroke-linecap="round"/>
          <path d="M52 87h16l3 10H49z" fill="#596071"/>` },
      },
    ] satisfies readonly PlannedVehicle[],
  },
} as const satisfies Record<MissionDomain, {
  status: 'ready' | 'upcoming'
  accent: string
  label: BilingualText
  heading: BilingualText
  icon: string
  brief?: readonly BilingualText[]
  roadmap?: readonly BilingualText[]
  vehicles?: readonly (PlannedVehicle | typeof LUNAR_VEHICLE | typeof CHANGE5_VEHICLE)[]
}>

export const VISIBLE_LOBBY_DOMAINS: readonly MissionDomain[] = (Object.keys(LOBBY_DOMAINS) as MissionDomain[])
  .filter(domain => LOBBY_DOMAINS[domain].status === 'ready')
