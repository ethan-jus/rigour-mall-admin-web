import { defineConfig, loadEnv } from 'vite'
import vue from '@vitejs/plugin-vue'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', 'MALL_')
  return {
    plugins: [vue()],
    server: {
      host: '127.0.0.1',
      proxy: { '/api': env.MALL_API_TARGET || 'http://127.0.0.1:8080' },
    },
  }
})
