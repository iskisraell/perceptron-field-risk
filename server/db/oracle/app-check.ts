/** Smoke check do reader operacional Oracle, incluindo escopo por identidade. */

import { config as loadEnv } from 'dotenv'
import oracledb from 'oracledb'

import { closeOraclePool, getOraclePool } from '../../src/lib/oracle'
import { OracleAppReader } from '../../src/lib/oracle-app-reader'

loadEnv({ path: new URL('../../../.env.local', import.meta.url) })

function required(name: string): string {
  const value = process.env[name]
  if (!value) throw new Error(`oracle app check: variável ${name} é obrigatória`)
  return value
}

async function main(): Promise<void> {
  required('ORACLE_USER'); required('ORACLE_PASSWORD'); required('ORACLE_CONNECT_STRING')
  const pool = await getOraclePool()
  const connection = await pool.getConnection()
  let clerkIds: string[]
  try {
    const result = await connection.execute<{ CLERK_ID: string }>('SELECT CLERK_ID FROM FR_USERS WHERE ACTIVE = 1 ORDER BY ID', [], { outFormat: oracledb.OUT_FORMAT_OBJECT })
    clerkIds = (result.rows ?? []).map((row) => row.CLERK_ID)
  } finally {
    await connection.close()
  }

  const reader = new OracleAppReader()
  let scopedUsers = 0
  let scopedFarms = 0
  let scopedEquipment = 0
  const allScored = await reader.listScoredInspections({})
  if (allScored.length === 0) throw new Error('nenhuma inspeção com snapshot foi lida do Oracle')

  for (const clerkId of clerkIds) {
    const user = await reader.resolveUser(clerkId)
    if (!user) throw new Error(`usuário ativo sem resolução: ${clerkId}`)
    let farmIds = user.role === 'DATA_ADMIN_DEMO' ? await reader.listAllFarmIds() : await reader.listFarmIdsByOrganizations(user.orgIds)
    if (user.role === 'SOMPO_REVIEWER') {
      const scope = await reader.listReviewerScope(user.id)
      const expanded = new Set<string>()
      for (const entry of scope) {
        if (entry.farmId) expanded.add(entry.farmId)
        if (entry.portfolioOrgId) for (const id of await reader.listFarmIdsByOrganizations([entry.portfolioOrgId])) expanded.add(id)
        if (entry.equipmentId) {
          const equipment = await reader.getEquipment(entry.equipmentId)
          if (equipment?.currentFarmId) expanded.add(equipment.currentFarmId)
        }
      }
      farmIds = [...expanded]
    }
    const farms = await reader.listFarms({ farmIds, page: 1, pageSize: 100, includeInactive: user.role === 'DATA_ADMIN_DEMO' })
    const equipment = await reader.listEquipment({ farmIds, page: 1, pageSize: 100, userId: user.role === 'RURAL_USER' ? user.id : undefined })
    if (farms.rows.some((farm) => !farmIds.includes(farm.id)) || equipment.rows.some(({ equipment: row }) => row.currentFarmId != null && !farmIds.includes(row.currentFarmId))) {
      throw new Error(`escopo Oracle inconsistente para ${user.role}`)
    }
    if (user.role === 'SOMPO_REVIEWER') {
      const reviewerRows = await reader.listScoredInspections({ farmIds })
      if (reviewerRows.some((row) => !farmIds.includes(row.inspection.farmId))) throw new Error('reviewer recebeu inspeção fora do assignment')
    }
    scopedUsers += 1; scopedFarms += farms.total; scopedEquipment += equipment.total
  }

  const first = allScored[0]
  const full = await reader.getInspectionFull(first.inspection.id)
  if (!full || full.inspection.id !== first.inspection.id) throw new Error('detalhe completo Oracle não foi carregado')
  console.log(`[oracle-app-check] users=${scopedUsers} farms=${scopedFarms} equipment=${scopedEquipment} scored_inspections=${allScored.length} first_detail_evidence=${full.evidence.length}`)
  await closeOraclePool()
}

main().catch((error) => {
  console.error('[oracle-app-check] falhou:', error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})
