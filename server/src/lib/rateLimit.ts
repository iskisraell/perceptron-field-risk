/**
 * rateLimit.ts — rate limit por IP (api-contract §7).
 *
 * Alvos v1: global 100 req/min/IP · dossiê público 10 req/min/IP · sign-upload 30 uploads/h.
 * Backing: in-memory (dev). Em produção o backing é Redis/BullMQ (F4) — esta interface
 * isola a troca: `RateLimiter` com impl `InMemoryRateLimiter`.
 */

import { createHash } from 'node:crypto'
import type { NextFunction, Request, Response } from 'express'

import { ApiErrors } from '../types/errors'

export interface RateLimitOptions {
  windowMs: number
  max: number
  /** Chave padrão = IP; permite customizar (ex.: usuário). */
  key?: (req: Request) => string
}

export interface RateLimiter {
  check(key: string, windowMs: number, max: number): { allowed: boolean; retryAfterSeconds: number; remaining: number }
}

interface Bucket {
  count: number
  resetAt: number
}

/** Implementação in-memory (dev). Sempre prefixa a chave para evitar colisão. */
export class InMemoryRateLimiter implements RateLimiter {
  private readonly buckets = new Map<string, Bucket>()

  check(key: string, windowMs: number, max: number): { allowed: boolean; retryAfterSeconds: number; remaining: number } {
    const now = Date.now()
    const bucket = this.buckets.get(key)
    if (!bucket || bucket.resetAt <= now) {
      this.buckets.set(key, { count: 1, resetAt: now + windowMs })
      return { allowed: true, retryAfterSeconds: 0, remaining: max - 1 }
    }
    if (bucket.count >= max) {
      return { allowed: false, retryAfterSeconds: Math.ceil((bucket.resetAt - now) / 1000), remaining: 0 }
    }
    bucket.count += 1
    return { allowed: true, retryAfterSeconds: 0, remaining: max - bucket.count }
  }
}

let cachedLimiter: RateLimiter | null = null

export function getRateLimiter(): RateLimiter {
  cachedLimiter ??= new InMemoryRateLimiter()
  return cachedLimiter
}

export function clientIp(req: Request): string {
  return req.ip ?? req.socket?.remoteAddress ?? 'unknown'
}

/** sha256 do IP (LGPD — `dossier_access_logs.ip_hash`, nunca o IP cru). */
export function hashIp(ip: string): string {
  return createHash('sha256').update(ip).digest('hex')
}

/** Middleware de rate limit. 429 → RATE_LIMITED + header Retry-After. */
export function rateLimit(options: RateLimitOptions): (req: Request, res: Response, next: NextFunction) => void {
  const limiter = getRateLimiter()
  return (req, res, next) => {
    const key = (options.key?.(req) ?? clientIp(req)) + `|${options.windowMs}:${options.max}`
    const result = limiter.check(key, options.windowMs, options.max)
    res.setHeader('X-RateLimit-Remaining', String(result.remaining))
    if (!result.allowed) {
      res.setHeader('Retry-After', String(result.retryAfterSeconds))
      next(ApiErrors.rateLimited('Limite de requisições excedido'))
      return
    }
    next()
  }
}
