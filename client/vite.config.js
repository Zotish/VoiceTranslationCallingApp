import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, process.cwd(), 'REACT_APP_BACKEND_URL');
  if (command === 'build' && process.env.NETLIFY && !env.REACT_APP_BACKEND_URL) {
    throw new Error('Set REACT_APP_BACKEND_URL in Netlify before building.');
  }
  return {
    plugins: [react()],
    envPrefix: 'REACT_APP_BACKEND_URL',
    server: { host: 'localhost', port: 3000, strictPort: true },
    build: { outDir: 'build' },
    test: { environment: 'jsdom' }
  };
});
