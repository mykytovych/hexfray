import react from '@vitejs/plugin-react';
import { defaultClientConditions, defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '../..', 'SERVER_');
  const port = env.SERVER_PORT ?? '3000';

  return {
    plugins: [react()],
    // MapLibre starts its worker as a module.
    worker: { format: 'es' },
    resolve: { conditions: ['hexfray-source', ...defaultClientConditions] },
    server: {
      // Fail when the port is taken instead of silently moving to another one.
      strictPort: true,
      // Same origin in development as in production, so no CORS is needed.
      proxy: {
        '/api': {
          target: `http://127.0.0.1:${port}`,
          ws: true,
          // The server compares Host and Origin of WebSocket requests.
          changeOrigin: false,
        },
      },
    },
  };
});
