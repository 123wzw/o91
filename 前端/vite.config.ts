import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'path'

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    port: 5173,
    https: {
      cert: '../后端/certs/cert.pem',
      key: '../后端/certs/key.pem',
    },
    proxy: {
      '/api': {
        target: 'https://localhost:4433',
        changeOrigin: true,
        secure: false,
      },
    },
  },
})
