import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  server: {
    watch: {
      // ignore build artifacts or large files that may be locked on Windows
      ignored: ['**/dist.zip', '**/dist/**', '**/node_modules/**']
    }
  }
})
