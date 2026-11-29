/**
 * vitest.config.ts — config de testes do servidor (F2).
 *
 * Os testes unitários do motor vivem em `src/motor/*.test.ts`. São testes
 * determinísticos (sem rede, sem DB, sem Clerk) que exercitam o GUARDIÃO de fatos,
 * o parse Zod do formato B e as faixas de classificação (config).
 */
import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    exclude: ['dist/**'],
    environment: 'node',
  },
})
