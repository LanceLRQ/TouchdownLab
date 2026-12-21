import * as THREE from 'three'
import { hash2, tileableFbm } from '../textures'
import { flagTexture } from '../lunar/change4Textures'

const { smoothstep, lerp } = THREE.MathUtils
const tau = Math.PI * 2
const byte = (x: number) => Math.min(255, Math.max(0, Math.round(x)))
const distance = (x: number) => Math.abs(x - Math.round(x))

// 仅保留原始像素，各拥有者独立上传及释放。G 为粗糙度，R 可另存地形高程。
interface Pixels { color: Uint8Array; data: Uint8Array; normal: Uint8Array }
type Surface = { map: THREE.DataTexture; normalMap: THREE.DataTexture; roughnessMap: THREE.DataTexture }
const surfaces = new Map<string, Pixels>()
let flagPixels: Uint8Array | undefined, badgePixels: Uint8Array | undefined, basinPixels: Uint8Array | undefined

function texture(pixels: Uint8Array, width: number, height: number, color: boolean) {
  const map = new THREE.DataTexture(pixels, width, height)
  map.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace
  map.wrapS = map.wrapT = THREE.RepeatWrapping
  map.generateMipmaps = true
  map.minFilter = THREE.LinearMipmapLinearFilter
  map.magFilter = THREE.LinearFilter
  map.anisotropy = 8
  map.needsUpdate = true
  return map
}

type Paint = (width: number, height: number, put: (
  i: number, r: number, g: number, b: number, rough: number, h: number, deposit?: number,
) => void) => void

function surface(width: number, height: number, paint: Paint): Pixels {
  const count = width * height, heights = new Float32Array(count)
  const color = new Uint8Array(4 * count), normal = new Uint8Array(color.length), data = new Uint8Array(color.length)
  paint(width, height, (i, r, g, b, rough, h, deposit = .5) => {
    const p = i * 4
    color[p] = byte(r)
    color[p + 1] = byte(g)
    color[p + 2] = byte(b)
    color[p + 3] = normal[p + 3] = data[p + 3] = 255
    data[p + 1] = byte(rough * 255)
    data[p] = byte(128 + 12 * h)
    data[p + 2] = byte(deposit * 255)
    heights[i] = h
  })
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x, p = 4 * i
      const dx = heights[y * width + (x + width - 1) % width] - heights[y * width + (x + 1) % width]
      const dy = heights[(y + height - 1) % height * width + x] - heights[(y + 1) % height * width + x]
      const n = 127.5 / Math.sqrt(1 + dx * dx + dy * dy)
      normal[p] = byte(127.5 + dx * n)
      normal[p + 1] = byte(127.5 + dy * n)
      normal[p + 2] = byte(127.5 + n)
    }
  }
  return { color, normal, data }
}

// 圆形大底面积内约 7 万格。两个错位矩形点阵取最近中心，解析六边形边距。
const heatshield: Paint = (w, h, put) => {
  for (let y = 0; y < h; y++) {
    const v = (y + .5) * 320 / h
    for (let x = 0; x < w; x++) {
      const u = (x + .5) * 278 / w
      let row = Math.round(v / 2) * 2, col = Math.round(u)
      const alt = 2 * Math.floor(v / 2) + 1, other = Math.floor(u) + .5
      if ((u - other) ** 2 + .75 * (v - alt) ** 2 < (u - col) ** 2 + .75 * (v - row) ** 2) {
        row = alt
        col = other
      }
      const dx = Math.abs(u - col), dy = Math.abs(v - row)
      const wall = smoothstep(Math.max(dx, .5 * dx + .75 * dy), .335, .5)
      const cell = hash2(2 * col % 556, row % 320, 11) - .5
      const grain = hash2(x, y, 12) - .5
      const shade = 200 + 24 * cell - 32 * wall + 15 * grain + 23 * (tileableFbm(x / w, y / h, 9, 3, 28) - .5)
      put(y * w + x, shade, shade - 8, shade - 26, .86 + .07 * wall + .06 * grain, .45 * wall + .035 * grain)
    }
  }
}

const backshell: Paint = (w, h, put) => {
  for (let y = 0; y < h; y++) {
    const v = (y + .5) / h, band = Math.floor(4 * v), dy = distance(v * 4) * h / 4
    for (let x = 0; x < w; x++) {
      const u = (x + .5) / w * 24 + .5 * (band % 2), dx = distance(u) * w / 24
      const rim = 1 - smoothstep(Math.min(dx, dy), .7, 2.4)
      const stud = Math.min((dx - 5) ** 2 + (distance(v * 32) * h / 32) ** 2,
        (dy - 5) ** 2 + (distance(u * 4) * w / 96) ** 2)
      const bolt = 1 - smoothstep(stud, .2, 5)
      const duct = Math.hypot((dx - 42.5) * 1.1, dy - 59)
      const hatch = band === 2 && Math.floor(u) % 4 === 1
      const rimBolt = hatch && Math.abs(duct - 23) < 1.5
      const panel = hash2(Math.floor(u) % 24, band, 12)
      const stripe = (v > .123 && v < .142 || v > .146 && v < .15) && dx > 3
      const shade = 210 + 18 * panel + 11 * hash2(x, y, 8) - 119 * rim - 135 * bolt
        - (hatch && duct < 24 ? 37 : 0) - (rimBolt ? 105 : 0)
      put(y * w + x, shade - (stripe ? 32 : 0), shade - 6 - (stripe ? 144 : 0), shade - 18 - (stripe ? 161 : 0),
        .74 + .13 * panel - .38 * bolt, .67 * bolt - .64 * rim - (rimBolt ? .68 : 0))
    }
  }
}

const canopy: Paint = (w, h, put) => {
  for (let y = 0; y < h; y++) {
    const v = (y + .5) / h
    const tape = 1 - smoothstep(Math.min(distance(v * 4) / 4, Math.abs(v - .035), Math.abs(v - .955)), .003, .008)
    for (let x = 0; x < w; x++) {
      const gore = (x + .5) / w * 48
      const seam = 1 - smoothstep(distance(gore), .012, .053), red = Math.floor(gore) % 2 === 0
      const weave = ((x % 4 < 2) !== (y % 4 < 2) ? .8 : -.8) + hash2(x, y, 13) - .5
      const tone = 1 - .36 * seam - .13 * tape + .033 * weave + .035 * (hash2(Math.floor(gore), 0, 17) - .5)
      put(y * w + x, (red ? 230 : 248) * tone, (red ? 72 : 241) * tone, (red ? 32 : 229) * tone,
        .69 + .09 * weave - .13 * tape, .38 * seam + .23 * tape + .044 * weave)
    }
  }
}

function foil(gold: boolean): Paint {
  return (w, h, put) => {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const u = x / w, v = y / h
        const curl = tileableFbm(u, v, 6, 4, 17) - .5
        const fold = Math.abs(tileableFbm(u + .053 * curl, v, 16, 4, 22) - .5)
        const wrinkle = tileableFbm(u, v + .02 * curl, 45, 3, 31)
        const ridge = Math.exp(-28 * fold)
        const rib = Math.abs(Math.sin(tau * (13 * u + 4 * v + .41 * curl)))
        const shade = .92 + .13 * wrinkle - .094 * ridge + .085 * curl + .04 * (rib - .5)
        put(y * w + x, (gold ? 253 : 223) * shade, (gold ? 182 : 222) * shade, (gold ? 73 : 218) * shade,
          (gold ? .28 : .34) + .16 * wrinkle - .11 * ridge, 3.8 * fold + 1.12 * ridge + 1.04 * wrinkle + 1.6 * curl + .89 * rib)
      }
    }
  }
}

const solar: Paint = (w, h, put) => {
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const u = x % 64, v = y % 64, a = Math.min(u, 63 - u), b = Math.min(v, 63 - v)
      const gap = a < 1 || b < 1 || a + b < 7
      const bar = a === 16 || b === 1 && a > 13 && a < 19
      const tone = 15 * hash2(x >> 6, y >> 6, 3) + (v % 4 === 2 ? 15 : 0)
      if (gap) put(y * w + x, 59, 62, 70, .65, -.49)
      else if (bar) put(y * w + x, 185, 201, 214, .16, .15)
      else put(y * w + x, 9 + tone, 37 + tone, 97 + 1.65 * tone, .19 + tone * .001, tone * .0017)
    }
  }
}

// 向量字标在固定采样网格上栅格化，浏览器与无字体的测试环境使用完全相同的徽牌。
function missionBadge() {
  const w = 768, h = 256, pixels = new Uint8Array(w * h * 4)
  const strokes: Record<string, number[][]> = {
    T: [[0,0, 6,0], [3,0, 3,8]], I: [[3,0, 3,8]], A: [[0,8, 3,0, 6,8], [1,5, 5,5]],
    N: [[0,8, 0,0, 6,8, 6,0]], W: [[0,0, 1,8, 3,4, 5,8, 6,0]],
    E: [[6,0, 0,0, 0,8, 6,8], [0,4, 5,4]], '-': [[1,4, 5,4]], '1': [[1,2, 3,0, 3,8]],
    C: [[6,0, 1,0, 0,1, 0,7, 1,8, 6,8]], S: [[6,0, 1,0, 0,1, 0,3, 1,4, 5,4, 6,5, 6,7, 5,8, 0,8]],
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = x - 126, dy = 127 - y
      const orbit = Math.hypot((.84 * dx - .54 * dy) / 120, (.54 * dx + .84 * dy) / 34)
      const orb = Math.hypot(dx, dy)
      const red = orb < 75
      const blue = Math.abs(orbit - 1) < .071 && (orb >= 75 || dy > 0) || Math.hypot(dx - 100, dy + 65) < 10
      pixels.set(blue ? [13, 51, 113, 255] : red ? [217, 58 + .24 * dx, 18, 255] : [248, 246, 239, 255], (y * w + x) * 4)
    }
  }
  for (const [word, oy, scale] of [['CNSA', 36, 12], ['TIANWEN-1', 162, 6.1]] as const) {
    for (const [j, letter] of [...word].entries()) {
      for (const stroke of strokes[letter]) {
        for (let k = 0; k < stroke.length - 2; k += 2) {
          const x = 268 + j * (scale + (word === 'CNSA' ? 4 : 1)) * 8 + stroke[k] * scale, y = oy + stroke[k + 1] * scale
          const dx = (stroke[k + 2] - stroke[k]) * scale, dy = (stroke[k + 3] - stroke[k + 1]) * scale
          for (let v = Math.floor(Math.min(y, y + dy) - scale); v <= Math.max(y, y + dy) + scale; v++) {
            for (let u = Math.floor(Math.min(x, x + dx) - scale); u <= Math.max(x, x + dx) + scale; u++) {
              const t = THREE.MathUtils.clamp(((u - x) * dx + (v - y) * dy) / (dx * dx + dy * dy), 0, 1)
              if (Math.hypot(x + t * dx - u, y + t * dy - v) < .58 * scale) pixels.set([19, 49, 105, 255], 4 * ((h - 1 - v) * w + u))
            }
          }
        }
      }
    }
  }
  return pixels
}

// 沙纹、风蚀与角砾共享一个周期域。B 通道留给各尺度的矿床色差，避免将近景沙纹放大成山脊。
const regolith: Paint = (w, h, put) => {
  const clasts = new Float32Array(w * h)
  for (let k = 0; k < 10100; k++) {
    const cx = w * hash2(k, 0, 42), cy = h * hash2(k, 1, 42)
    const r = 1 + 6.7 * hash2(k, 2, 42) ** 5, angle = tau * hash2(k, 3, 42)
    const c = Math.cos(angle), s = Math.sin(angle)
    for (let y = Math.floor(cy - r); y <= cy + r; y++) {
      for (let x = Math.floor(cx - r); x <= cx + r; x++) {
        const a = (x - cx) / r, b = (y - cy) / r
        const u = a * c - b * s, v = (a * s + b * c) * 1.53
        const d = Math.max(Math.abs(u), Math.abs(v), Math.abs(u + v) * .76, Math.abs(u - v) * .64)
        if (d >= 1) continue
        const p = (y + h) % h * w + (x + w) % w
        clasts[p] = Math.max(clasts[p], Math.min(3 * (1 - d), .8 + .19 * u))
      }
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x, u = x / w, v = y / h, stone = clasts[i]
      const mineral = tileableFbm(u, v, 5, 5, 34) - .5
      const wind = tau * (12 * u - 9 * v + 1.26 * mineral)
      const ripple = (.59 + mineral) * (Math.sin(wind) + .35 * Math.cos(2 * wind - .72))
      const sand = tileableFbm(u, v, 58, 4, 87) - .5, grit = hash2(x, y, 27) - .5
      const tone = 1 + .32 * mineral + .19 * sand + .24 * grit + .04 * ripple
      put(i, (199 - 115 * stone) * tone, (106 - 39 * stone) * tone, (63 - 7 * stone) * tone,
        .89 - .23 * stone + .13 * grit, 1.35 * stone + .74 * ripple + .46 * sand + .39 * grit + mineral * 3, .5 + mineral + sand * .32)
    }
  }
}

// 经纬图 0.5,0.5 = 本初子午线赤道，v 向北。每层噪声、环形山和地貌包络均环绕经度。
const planet: Paint = (w, h, put) => {
  const impacts = new Float32Array(w * h)
  for (let k = 0; k < 10500; k++) {
    const cy = h * (.03 + .91 * hash2(k, 0, 56)), cx = w * hash2(k, 1, 56)
    const cosLat = Math.sin(Math.PI * cy / h), r = 1.3 + 49 / (1 + .055 * k) ** .69
    const age = (.35 + .65 * hash2(k, 2, 56)) * (1 - .55 * smoothstep(cy / h, .47, .63))
    for (let y = Math.max(0, Math.floor(cy - 1.6 * r)); y <= Math.min(h - 1, cy + 1.6 * r); y++) {
      for (let x = Math.floor(cx - 1.6 * r / cosLat); x <= cx + 1.6 * r / cosLat; x++) {
        const a = (x - cx) * cosLat / r, b = (y - cy) / r
        const d = Math.sqrt(a * a + b * b)
        if (d > 1.6) continue
        const lip = Math.exp(-((d - 1) ** 2) * 49)
        impacts[y * w + (x + w) % w] += age * (1.3 * lip - Math.max(0, 1 - d * d) + .13 * lip * Math.sin(9 * Math.atan2(a, b)))
      }
    }
  }
  // 按列预计算低频地貌，无需逐像素重复三角函数及格点哈希。
  const low = new Float32Array(w * h), fine = new Float32Array(w * h)
  for (let step = 128; step >= 2; step /= 2) {
    const layer = step >= 16 ? low : fine
    const nx = w / step
    const grid = Float32Array.from({ length: nx * (h / step + 1) }, (_, i) => hash2(i % nx, Math.floor(i / nx), step) - .5)
    for (let y = 0; y < h; y++) {
      const row = Math.floor(y / step) * nx, ty = smoothstep(y % step, 0, step)
      for (let x = 0; x < w; x++) {
        const col = Math.floor(x / step), i = row + col, j = row + (col + 1) % nx
        const a = lerp(grid[i], grid[i + nx], ty), b = lerp(grid[j], grid[j + nx], ty)
        layer[y * w + x] += lerp(a, b, smoothstep(x % step, 0, step)) * (step >= 16 ? .57 : .77)
      }
    }
  }
  let lon = 0, lat = 0
  function region(x: number, y: number, width: number, height: number) {
    const d = Math.abs(lon - x)
    const a = Math.min(d, 360 - d) / width, b = (lat - y) / height
    return 1 - smoothstep(a * a + b * b, .06, 1.36)
  }
  for (let y = 0; y < h; y++) {
    const latitude = (y / (h - 1) - .5) * 180, taper = 1 - smoothstep(Math.abs(latitude), 74, 89)
    for (let x = 0; x < w; x++) {
      const i = y * w + x, longitude = (x / w - .5) * 360
      const drift = low[i] * taper, grit = fine[i] * taper, craters = impacts[i]
      lon = longitude + 13 * drift + 2.2 * grit
      lat = latitude + 9 * drift - 2 * grit
      const basalt = Math.max(region(111, 43, 37, 31), region(293, 48, 31, 32), region(66, 5, 14, 20),
        region(70, 17, 7, 11), region(37, -14, 38, 10), region(160, -30, 35, 16))
      const plateau = Math.max(region(-112, 8, 46, 38), region(146, 23, 18, 15))
      const basin = Math.max(region(69, -42, 23, 15), region(-43, -50, 17, 12), region(88, 13, 13, 12))
      const canyon = (1 - smoothstep(Math.abs(longitude + 67), 19, 37))
        * (1 - smoothstep(Math.abs(latitude + 11 + drift * 6 + grit * 1.2 + (longitude + 67) * .087), .21, 2.2))
      const ice = smoothstep(latitude + 10 * drift + 2.4 * grit, 78, 82)
      const tone = 196 + drift * 53 + grit * 24 + 29 * craters - 78 * basalt + 38 * plateau + 21 * basin - 78 * canyon
      put(i, lerp(tone, 240 + 14 * grit, ice), lerp(107 + .61 * (tone - 196) + 13 * plateau, 232 + 13 * grit, ice),
        lerp(64 + .25 * (tone - 196) + 7 * plateau, 226 + 12 * grit, ice),
        .88 - .13 * basalt - .32 * ice + .095 * grit, 2.5 * drift + .45 * grit + craters - 2 * canyon + 2.1 * plateau - 2 * basin)
    }
  }
}

// 中尺度退化撞击坑。跨边界的溅射毯和法线均按周期取样，供公里至百公里地貌叠加。
function impactAtlas() {
  const size = 1024, mask = size - 1, n = size * size
  const heights = new Float32Array(n), ejecta = new Float32Array(n)
  const pixels = new Uint8Array(n * 4)
  for (let i = 0; i < 2400; i++) {
    const cx = size * hash2(i, 0, 73), cy = size * hash2(i, 1, 73)
    const radius = 1.7 + 55 / (1 + .16 * i) ** .63, reach = radius * 1.65
    const fresh = .29 + .71 * hash2(i, 2, 73), axis = hash2(i, 3, 73) * tau
    for (let y = Math.floor(cy - reach); y <= cy + reach; y++) {
      for (let x = Math.floor(cx - reach); x <= cx + reach; x++) {
        const u = (x - cx) / radius, v = (y - cy) / radius, angle = Math.atan2(u, v) + axis
        const r = Math.sqrt(u * u + v * v) * (1 + .032 * Math.sin(3 * angle) + .013 * Math.cos(9 * angle))
        if (r > 1.55) continue
        const k = (y & mask) * size + (x & mask)
        const rim = Math.exp(-35 * (r - 1) ** 2), bowl = Math.max(0, 1 - r * r)
        const rays = Math.max(0, Math.cos(13 * angle + 1.6 * Math.sin(5 * angle) + r)) ** 6
        heights[k] += radius * fresh * (.074 * rim - .18 * bowl)
        ejecta[k] += fresh * (.29 * rim - .17 * bowl + .32 * rays * Math.max(0, 1 - 3 * Math.abs(r - 1.2)))
      }
    }
  }
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const k = y * size + x
      const dx = heights[y * size + ((x - 1) & mask)] - heights[y * size + ((x + 1) & mask)]
      const dy = heights[((y - 1) & mask) * size + x] - heights[((y + 1) & mask) * size + x]
      pixels[k * 4] = byte(128 + 97 * dx)
      pixels[k * 4 + 1] = byte(128 + 97 * dy)
      pixels[k * 4 + 2] = byte(128 + 235 * ejecta[k])
      pixels[k * 4 + 3] = 255
    }
  }
  return pixels
}

export class MarsTextures {
  private readonly loaded = new Map<string, Surface>()
  private impacts?: THREE.DataTexture
  private readonly markings = new Map<string, THREE.DataTexture>()

  private maps(key: string, w: number, h: number, paint: Paint) {
    let maps = this.loaded.get(key)
    if (!maps) {
      let pixels = surfaces.get(key)
      if (!pixels) {
        pixels = surface(w, h, paint)
        surfaces.set(key, pixels)
      }
      maps = { map: texture(pixels.color, w, h, true), normalMap: texture(pixels.normal, w, h, false),
        roughnessMap: texture(pixels.data, w, h, false) }
      if (key === 'planet') {
        for (const map of Object.values(maps)) map.wrapT = THREE.ClampToEdgeWrapping
      }
      this.loaded.set(key, maps)
    }
    return maps
  }

  get heatshield() { return this.maps('heatshield', 1024, 1024, heatshield) }
  get backshell() { return this.maps('backshell', 2048, 512, backshell) }
  get canopy() { return this.maps('canopy', 2048, 512, canopy) }
  get gold() { return this.maps('gold', 512, 512, foil(true)) }
  get silver() { return this.maps('silver', 512, 512, foil(false)) }
  get solar() { return this.maps('solar', 1024, 512, solar) }
  get regolith() { return this.maps('regolith', 1024, 1024, regolith) }
  get planet() { return this.maps('planet', 2048, 1024, planet) }
  get basins() { return this.impacts ??= texture(basinPixels ??= impactAtlas(), 1024, 1024, false) }

  private decal(name: string, pixels: Uint8Array, w: number, h: number) {
    let map = this.markings.get(name)
    if (!map) {
      map = texture(pixels, w, h, true)
      map.wrapS = map.wrapT = THREE.ClampToEdgeWrapping
      this.markings.set(name, map)
    }
    return map
  }

  get flag() {
    if (!flagPixels) {
      const flag = flagTexture()
      flagPixels = flag.image.data as Uint8Array
      flag.dispose()
    }
    return this.decal('flag', flagPixels, 300, 200)
  }

  get insignia() { return this.decal('insignia', badgePixels ??= missionBadge(), 768, 256) }

  dispose() {
    for (const surface of this.loaded.values()) for (const map of Object.values(surface)) map.dispose()
    for (const map of this.markings.values()) map.dispose()
    this.impacts?.dispose()
    this.impacts = undefined
    this.loaded.clear()
    this.markings.clear()
  }
}
