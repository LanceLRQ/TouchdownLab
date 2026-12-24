import { defineConfig } from 'vitest/config'
import { cpSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, URL } from 'node:url'

export default defineConfig(({ mode }) => ({
  base: mode === 'toy' ? './' : process.env.VITE_BASE_PATH || '/',
  define: {
    ...mode === 'toy' && { 'import.meta.env.VITE_HO3_MEDIA_BASE_URL': '""' },
    // 直接嵌入许可正文和署名，避免 Toy 容器拦截打开 TXT，原始许可文件仍随包分发。
    ...(mode === 'toy' || mode === 'test') && {
      __TOY_LICENSES__: JSON.stringify(readFileSync('public/THIRD-PARTY-LICENSES.txt', 'utf8').replace(/^https?:\/\/.*\r?\n/gm, '')),
    },
  },
  plugins: [mode === 'toy' && {
    name: 'bilibili-toy',
    transformIndexHtml(html) {
      return {
        html: html.replace(/^ *<(?:link rel="canonical"|meta (?:property="og:|name="twitter:)).*\n/gm, ''),
        tags: [{
          tag: 'script',
          attrs: { defer: true, src: '//s1.hdslb.com/bfs/seed/toy/app/sdk/toy-sdk.js' },
          injectTo: 'head-prepend',
        }],
      }
    },
    // 参考文献只展示署名与标题，不将站外地址打入 Toy 的静态资源。
    transform(code, id) {
      if (/\/ui\/(disclaimerModal|vehicleSpecModal|asteroidSpecModal|asteroidFootageCredits)\.ts$/.test(id)) {
        return code.replace(/(['"])https?:\/\/[^'"\s]+\1/g, "''")
      }
    },
    writeBundle({ dir }) {
      // 排除网站托管配置、封面及开发机本地的天问二号影像包。
      for (const name of ['favicon.svg', 'THIRD-PARTY-LICENSES.txt', 'models', 'textures']) {
        cpSync(join('public', name), join(dir!, name), { recursive: true })
      }
    },
  }],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    host: '0.0.0.0',
    port: 5180,
  },
  build: {
    outDir: mode === 'toy' ? 'dist-toy' : 'dist',
    copyPublicDir: mode !== 'toy',
    target: 'es2022',
    // 大厅和档案共用的矢量缩略图独立缓存，避免把图像文本装入首屏 JS。
    assetsInlineLimit(filePath) {
      if (filePath.includes('/assets/vehicles/') && filePath.endsWith('.svg')) return false
    },
    sourcemap: mode !== 'toy' && process.env.VITE_SOURCEMAP === 'true',
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('/node_modules/three/')) return 'vendor-three'
          if (id.endsWith('/src/core/asteroid/ho3RehearsalData.ts')) return 'ho3RehearsalData'
          // 两域共用的顶层基础模块合包，天体专属子目录仍由动态入口分割。
          if (/\/src\/core\/[^/]+\.ts$/.test(id)) return 'core'
        },
      },
    },
  },
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
  },
}))
