import { describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import { MarsTextures } from './marsTextures'

describe('火星材质', () => {
  it('PBR 通道与颜色空间、纹理过滤及多拥有者释放相互独立', () => {
    const first = new MarsTextures(), second = new MarsTextures()
    const surfaces = ['heatshield', 'backshell', 'solar', 'canopy', 'gold', 'silver', 'regolith', 'planet'] as const
    for (const key of surfaces) {
      const maps = first[key]
      for (const [kind, map] of Object.entries(maps)) {
        expect(map.colorSpace).toEqual(kind === 'map' ? THREE.SRGBColorSpace : THREE.NoColorSpace)
        expect(map.anisotropy).toBe(8)
        expect(map.generateMipmaps).toBe(true)
        expect(map.minFilter).toBe(THREE.LinearMipmapLinearFilter)
        const data = map.image.data!
        const samples = new Set<number>()
        for (let i = 1; i < data.length; i += 4 * 79) samples.add(data[i])
        expect(samples.size).toBeGreaterThan(3)
      }
      expect(second[key].map === maps.map).toBe(false)
      expect(second[key].map.image.data === maps.map.image.data).toBe(true)
    }
    expect(first.heatshield.map.image.width).toBe(1024)
    expect(first.heatshield.map.image.height).toBe(1024)
    const own = vi.spyOn(first.solar.normalMap, 'dispose')
    const other = vi.spyOn(second.solar.normalMap, 'dispose')
    first.dispose()
    first.dispose()
    expect(own).toHaveBeenCalledTimes(1)
    expect(other).not.toHaveBeenCalled()
    second.dispose()
    expect(other).toHaveBeenCalledTimes(1)
  })

  it('伞衣 48 幅相间、国旗与任务徽牌均可在无 Canvas 环境下生成', () => {
    const textures = new MarsTextures()
    const { width } = textures.canopy.map.image
    const data = textures.canopy.map.image.data!
    for (let i = 0; i < 48; i++) {
      const x = Math.floor((i + .5) * width / 48)
      const green = data[4 * (width * 60 + x) + 1]
      expect(green > 180).toBe(i % 2 === 1)
    }
    expect(textures.flag.image.data![4 * (149 * 300 + 50) + 1]).toBeGreaterThan(200)
    expect(textures.flag.image.data![1]).toBeLessThan(70)
    expect(textures.insignia.image.data![4 * (128 * 768 + 125) + 1]).toBeLessThan(80)
    const badge = textures.insignia.image
    let border = 255
    for (let row = 0; row < badge.height; row++) {
      const start = row * badge.width * 4
      border = Math.min(border, badge.data![start], badge.data![start + 4 * (badge.width - 1)])
    }
    expect(border).toBeGreaterThan(240)
    textures.dispose()
  })

  it('经度连续，北极冠比赤道亮，乌托邦/大瑟提斯/阿西达利亚低地暗于塔尔西斯和埃律西昂', () => {
    const textures = new MarsTextures()
    const { width, height } = textures.planet.map.image
    const data = textures.planet.map.image.data!
    expect([width, height]).toEqual([2048, 1024])
    const red = (lon: number, lat: number) => data[4 * (Math.round((lat + 90) / 180 * (height - 1)) * width
      + Math.round((lon + 180) / 360 * width))]
    for (const low of [red(111, 43), red(66, 5), red(-67, 48)]) {
      expect(low).toBeLessThan(Math.min(red(-112, 8), red(146, 23)))
    }
    expect(red(0, 89)).toBeGreaterThan(red(0, 0))
    expect(red(-67, -11)).toBeLessThan(red(-67, 0))
    let error = 0
    for (let y = 0; y < height; y++) error += Math.abs(data[4 * y * width] - data[4 * (y * width + width - 1)])
    expect(error / height).toBeLessThan(8)
    expect(textures.planet.map.wrapS).toBe(THREE.RepeatWrapping)
    expect(textures.planet.map.wrapT).toBe(THREE.ClampToEdgeWrapping)
    textures.dispose()
  })
})
