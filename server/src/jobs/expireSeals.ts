/**
 * expireSeals.ts — runner do job de expiração de selos (P1).
 *
 * Uso (apenas dev/sandbox): `npm --prefix server run db:expire-seals`
 * (ou `bun run db:expire-seals` em server/).
 *
 * NUNCA rodar em produção: o guard `NODE_ENV === 'production'` aborta o job.
 * Transiciona selos ACTIVE → EXPIRED com valid_until no passado e atualiza o
 * espelho do equipamento (status → SEAL_EXPIRED, current_seal_id → null).
 * Idempotente — pode rodar repetidamente. Oracle First (S9 / ADR-0005).
 */

import { runSealExpiryJobOracle } from '../lib/seal-expiry'

async function main(): Promise<void> {
  if (process.env.NODE_ENV === 'production') {
    console.error('[db:expire-seals] ABORTADO: este job é apenas para dev/sandbox (NODE_ENV=production).')
    process.exit(1)
  }

  const result = await runSealExpiryJobOracle()
  console.log(`[db:expire-seals] selos expirados: ${result.expiredCount}`)
  if (result.expiredSealIds.length > 0) {
    console.log(`[db:expire-seals] ids: ${result.expiredSealIds.join(', ')}`)
  }
}

main().catch((err) => {
  console.error('[db:expire-seals] falhou:', err)
  process.exitCode = 1
})