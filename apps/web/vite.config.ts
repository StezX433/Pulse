import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
  // The API's settings are in the .env file at the root of the repository.
  const { PORT = '3000', API_URL = `http://127.0.0.1:${PORT}` } = loadEnv(mode, '../..', '');
  return {
    plugins: [react()],
    server: {
      port: 5173,
      strictPort: true,
      proxy: {
        // Pages and API routes have the same names, such as /tasks, so the API gets a prefix here.
        '/api': { target: API_URL, ws: true, rewrite: (path) => path.replace(/^\/api/, '') },
      },
    },
  };
});
