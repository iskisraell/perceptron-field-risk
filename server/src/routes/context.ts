/**
 * context.ts — contexto climático/hídrico da fazenda (S6).
 *
 * - POST /api/context/weather — busca clima (Open-Meteo) + hídrico (GloFAS via
 *   Open-Meteo Flood) para um ponto, persiste snapshots em FR_WEATHER_SNAPSHOTS/
 *   FR_HYDRIC_SNAPSHOTS e devolve o contexto normalizado. Fail-safe: sem dados,
 *   o nível é ATENCAO — nunca NORMAL.
 * - GET  /api/context/weather?farmId= — últimos snapshots persistidos.
 *
 * Oracle-first; o frontend nunca decide risco (ADR-0004).
 */

import { Router } from 'express'
import { z } from 'zod'

import { authed, queryString } from '../lib/http'
import { parseBody, parseQuery } from '../lib/validation'
import { ApiErrors } from '../types/errors'
import { OracleAppReader } from '../lib/oracle-app-reader'
import { OracleAppStore } from '../lib/oracle-app-store'
import { fetchWeatherSnapshot, fetchHydricSnapshot, fetchWeatherForecast } from '../lib/weather'
import { getPlantingWindow } from '../lib/zarc'
import { uuidv7 } from '../lib/uuid'

export const contextRouter = Router()

const fetchWeatherSchema = z.strictObject({
  farmId: z.string().uuid(),
  operationId: z.string().uuid().optional(),
})

// POST /api/context/weather
contextRouter.post(
  '/weather',
  ...authed(['FIELD_OPERATOR', 'RURAL_USER', 'SOMPO_REVIEWER', 'DATA_ADMIN_DEMO'], async (req, res) => {
    const body = parseBody(fetchWeatherSchema, req.body, req.requestId)
    const reader = new OracleAppReader()
    const store = new OracleAppStore()

    const farm = await reader.getFarm(body.farmId)
    if (!farm) throw ApiErrors.notFound('Fazenda não encontrada', { requestId: req.requestId })
    if (!req.ctx.farmIds.includes(body.farmId) && req.ctx.role !== 'DATA_ADMIN_DEMO') {
      throw ApiErrors.scopeForbidden('Fazenda fora do escopo do usuário', { requestId: req.requestId })
    }
    const lat = farm.lat
    const lng = farm.lng
    if (lat == null || lng == null) {
      throw ApiErrors.validation('Fazenda sem coordenadas para contexto climático', [{ field: 'farmId', issue: 'fazenda sem lat/lng' }], { requestId: req.requestId })
    }

    const [weather, hydric] = await Promise.all([fetchWeatherSnapshot(lat, lng), fetchHydricSnapshot(lat, lng)])
    const weatherId = uuidv7()
    const hydricId = uuidv7()
    await store.withTransaction(async (tx) => {
      await store.insertWeatherSnapshot(tx, {
        id: weatherId,
        farmId: body.farmId,
        operationId: body.operationId ?? null,
        lat,
        lng,
        provider: weather.provider,
        fetchedAt: new Date(weather.fetchedAt),
        tempC: weather.tempC ?? null,
        humidityPct: weather.humidityPct ?? null,
        windSpeedKmh: weather.windSpeedKmh ?? null,
        windGustKmh: weather.windGustKmh ?? null,
        precipitationMm: weather.precipitationMm ?? null,
        weatherCode: weather.weatherCode ?? null,
        riskLevel: weather.weatherRiskLevel,
        rawJson: weather,
      })
      await store.insertHydricSnapshot(tx, {
        id: hydricId,
        farmId: body.farmId,
        operationId: body.operationId ?? null,
        lat,
        lng,
        provider: hydric.provider,
        fetchedAt: new Date(hydric.fetchedAt),
        riverDischarge: hydric.riverDischarge ?? null,
        floodRisk: hydric.floodRisk,
        riskLevel: hydric.weatherRiskLevel,
        rawJson: hydric,
      })
    })

    res.status(201).json({
      farmId: body.farmId,
      operationId: body.operationId ?? null,
      weather: { ...weather, id: weatherId },
      hydric: { ...hydric, id: hydricId },
    })
  }),
)

// GET /api/context/weather?farmId=
contextRouter.get(
  '/weather',
  ...authed(['FIELD_OPERATOR', 'RURAL_USER', 'SOMPO_REVIEWER', 'DATA_ADMIN_DEMO'], async (req, res) => {
    const farmId = queryString(req, 'farmId')
    const reader = new OracleAppReader()
    if (farmId && !req.ctx.farmIds.includes(farmId) && req.ctx.role !== 'DATA_ADMIN_DEMO') {
      throw ApiErrors.scopeForbidden('Fazenda fora do escopo do usuário', { requestId: req.requestId })
    }
    const [weather, hydric] = await Promise.all([
      farmId ? reader.getLatestWeatherSnapshot(farmId) : Promise.resolve(null),
      farmId ? reader.getLatestHydricSnapshot(farmId) : Promise.resolve(null),
    ])
    res.status(200).json({ farmId: farmId ?? null, weather, hydric })
  }),
)

// GET /api/context/forecast?farmId= — previsão pública (Open-Meteo), não persistida.
contextRouter.get(
  '/forecast',
  ...authed(['FIELD_OPERATOR', 'RURAL_USER', 'SOMPO_REVIEWER', 'DATA_ADMIN_DEMO'], async (req, res) => {
    const farmId = queryString(req, 'farmId')
    if (!farmId) throw ApiErrors.validation('farmId é obrigatório', [{ field: 'farmId', issue: 'ausente' }], { requestId: req.requestId })
    if (!req.ctx.farmIds.includes(farmId) && req.ctx.role !== 'DATA_ADMIN_DEMO') {
      throw ApiErrors.scopeForbidden('Fazenda fora do escopo do usuário', { requestId: req.requestId })
    }
    const reader = new OracleAppReader()
    const farm = await reader.getFarm(farmId)
    if (!farm) throw ApiErrors.notFound('Fazenda não encontrada', { requestId: req.requestId })
    if (farm.lat == null || farm.lng == null) {
      throw ApiErrors.validation('Fazenda sem coordenadas para previsão', [{ field: 'farmId', issue: 'fazenda sem lat/lng' }], { requestId: req.requestId })
    }
    const forecast = await fetchWeatherForecast(farm.lat, farm.lng, 15)
    res.status(200).json({ farmId, forecast })
  }),
)

// GET /api/context/planting-window?farmId= — próxima janela de plantio indicada (ZARC/MAPA),
// cruzando cultura da fazenda + município. Referência estática, não muda em tempo real.
contextRouter.get(
  '/planting-window',
  ...authed(['FIELD_OPERATOR', 'RURAL_USER', 'SOMPO_REVIEWER', 'DATA_ADMIN_DEMO'], async (req, res) => {
    const farmId = queryString(req, 'farmId')
    if (!farmId) throw ApiErrors.validation('farmId é obrigatório', [{ field: 'farmId', issue: 'ausente' }], { requestId: req.requestId })
    if (!req.ctx.farmIds.includes(farmId) && req.ctx.role !== 'DATA_ADMIN_DEMO') {
      throw ApiErrors.scopeForbidden('Fazenda fora do escopo do usuário', { requestId: req.requestId })
    }
    const reader = new OracleAppReader()
    const farm = await reader.getFarm(farmId)
    if (!farm) throw ApiErrors.notFound('Fazenda não encontrada', { requestId: req.requestId })
    if (!farm.city || !farm.cropType) {
      res.status(200).json({ farmId, window: null })
      return
    }
    const window = getPlantingWindow(farm.city, farm.cropType)
    res.status(200).json({ farmId, window })
  }),
)
