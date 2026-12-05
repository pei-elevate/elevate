import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    // Imports internos com '@/…' em vez de caminhos relativos longos.
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  // Com `npm run dev` fora do Docker, /api vai para o backend local (no Docker, trata o Nginx).
  server: { proxy: { '/api': 'http://localhost:8000' } },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.{ts,tsx,mjs}'],
    coverage: {
      provider: 'v8',
      reporter: ['text-summary', 'lcov'],
      include: ['src/**'],
      // `test:coverage` (e o CI) falha se a cobertura descer abaixo destes valores.
      thresholds: { lines: 85, statements: 84, branches: 83, functions: 78 },
    },
  },
});
