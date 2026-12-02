import { defineConfig } from 'vitest/config'
import path from 'path'

export default defineConfig({
  test: {
    environment: 'node',
    globals: true,
    // Component tests (.test.tsx) opt into jsdom with a `@vitest-environment jsdom` docblock
    include: ['__tests__/**/*.test.ts', '__tests__/**/*.test.tsx'],
  },
  // tsconfig keeps JSX as-is for Next.js; tests need it compiled
  esbuild: {
    jsx: 'automatic',
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname),
    },
  },
})
