import react from '@vitejs/plugin-react';
import { defaultClientConditions, defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  resolve: { conditions: ['hexfray-source', ...defaultClientConditions] },
  server: {
    // Same origin in development as in production, so no CORS is needed.
    proxy: { '/api': 'http://127.0.0.1:3000' },
  },
});
