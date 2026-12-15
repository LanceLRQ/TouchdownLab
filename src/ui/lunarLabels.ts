import type { LunarRendezvous, LunarAscentGuidanceMode, LunarHdaStrategy, LunarTerrainPreset } from '@/core/lunar/types'
import type { BilingualText } from '@/i18n'

export const LUNAR_ASCENT_LABELS: Record<LunarAscentGuidanceMode, BilingualText> = {
  EXPLICIT_ADAPTIVE: ['自适应动力显式制导', 'Adaptive explicit guidance'],
  OPEN_LOOP_PITCH: ['开环程序俯仰', 'Open-loop pitch'],
}

export const LUNAR_PRESET_LABELS: Record<LunarTerrainPreset, BilingualText> = {
  MONS_RUMKER_MARE: ['吕姆克山玄武岩月海', 'Mons Rümker basalt plain'],
  VON_KARMAN_NOMINAL: ['冯·卡门坑标称地形', 'Von Kármán nominal'],
  MARE_IMBRIUM_BOULDERS: ['雨海巨石滩', 'Mare Imbrium boulder field'],
  CRATER_LABYRINTH: ['撞击坑迷阵', 'Crater labyrinth'],
  STEEP_SLOPE_TRAP: ['斜坡与隐藏矮石', 'Steep slope trap'],
  EXTREME_SURVIVAL: ['极限求生', 'Extreme survival'],
}
export const LUNAR_STRATEGY_LABELS: Record<LunarHdaStrategy, BilingualText> = {
  BASELINE_COST: ['单扫加权选点', 'Baseline cost'],
  FUEL_REACHABLE: ['燃料可达选点', 'Fuel-reachable'],
  DUAL_SCAN_DIVERT: ['双扫在线改道', 'Dual-scan divert'],
  FOOTPAD_AWARE: ['四足与偏航联合选点', 'Footpad-aware'],
}

export const LUNAR_SENSOR_LABELS: Record<LunarRendezvous['sensor'], BilingualText> = {
  MICROWAVE: ['轨返微波雷达锁定', 'Orbiter · Microwave lock'],
  LIDAR: ['轨返激光雷达锁定', 'Orbiter · LiDAR lock'],
  OPTICAL: ['轨返光学敏感器锁定', 'Orbiter · Optical lock'],
  MECHANICAL: ['轨返机械连接', 'Orbiter · Mechanical contact'],
} as const

export const LUNAR_CLAW_LABELS: Record<LunarRendezvous['stage'], BilingualText> = {
  FAR_PHASING: ['远程导引', 'Phasing'], APPROACH: ['自主交会', 'Approach'], FINAL_CAPTURE: ['最终逼近', 'Final approach'],
  CAPTURE: ['捕获', 'Capture'], ALIGN: ['校正', 'Alignment'], LOCK: ['锁紧', 'Locking'],
  SAMPLE_TRANSFER: ['样品转移', 'Transfer'], COMPLETE: ['转移完成', 'Complete'],
} as const
