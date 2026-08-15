import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

const workspaceRoot = fileURLToPath(new URL('..', import.meta.url))

export default defineConfig({
  plugins: [vue()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url))
    }
  },
  server: {
    host: '0.0.0.0',
    port: 5175,
    fs: {
      allow: [workspaceRoot],
    },
    proxy: {
      '/api': {
        target: 'http://localhost:3000',
        changeOrigin: true
      }
    }
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return
          if (id.includes('@element-plus/icons-vue')) return 'vendor-element-icons'
          if (id.includes('element-plus/es/components/table') || id.includes('element-plus/es/components/pagination') || id.includes('element-plus/es/components/statistic')) {
            return 'vendor-element-data'
          }
          if (
            id.includes('element-plus/es/components/form') ||
            id.includes('element-plus/es/components/input') ||
            id.includes('element-plus/es/components/input-number') ||
            id.includes('element-plus/es/components/select') ||
            id.includes('element-plus/es/components/radio') ||
            id.includes('element-plus/es/components/switch') ||
            id.includes('element-plus/es/components/time-select')
          ) {
            return 'vendor-element-form'
          }
          if (
            id.includes('element-plus/es/components/dialog') ||
            id.includes('element-plus/es/components/drawer') ||
            id.includes('element-plus/es/components/dropdown') ||
            id.includes('element-plus/es/components/popconfirm') ||
            id.includes('element-plus/es/components/message') ||
            id.includes('element-plus/es/components/message-box') ||
            id.includes('element-plus/es/components/loading')
          ) {
            return 'vendor-element-overlay'
          }
          if (id.includes('element-plus')) return 'vendor-element-core'
          if (id.includes('vue-router') || id.includes('pinia') || id.includes('/vue/')) return 'vendor-vue'
          return 'vendor'
        }
      }
    }
  }
})
