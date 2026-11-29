/**
 * Seleção do armazenamento operacional do app.
 *
 * `oracle` é o default (S9 / ADR-0005). A chave `postgres` ainda é aceita
 * como valor explícito (rollback de configuração), mas o runtime Oracle-first
 * não depende mais do Postgres — leituras e mutações usam as tabelas FR_*.
 */

import { ApiErrors } from '../types/errors'

export type AppStorageProvider = 'postgres' | 'oracle'

export function getAppStorageProvider(): AppStorageProvider {
  const value = (process.env.APP_DB_PROVIDER ?? 'oracle').trim().toLowerCase()
  if (value === 'postgres' || value === 'oracle') return value
  throw new Error(`APP_DB_PROVIDER inválido: ${value}. Use postgres ou oracle.`)
}