/**
 * s3.ts — interface de storage (S3 privado + signed URL) com fallback local/mock.
 *
 * Fonte: api-contract §8 (sign-upload / signed-url) e schema-sql §1.7 (fotos nunca no
 * Postgres; uuidv7 da evidência = s3_key).
 *
 * Três implementações atrás da MESMA interface `StorageClient`:
 * - `S3StorageClient` (S6): AWS SDK v3, credenciais via default provider chain
 *   (aceita credenciais temporárias do AWS Student Lab: AWS_ACCESS_KEY_ID +
 *   AWS_SECRET_ACCESS_KEY + AWS_SESSION_TOKEN). Exige `S3_BUCKET` e região.
 * - `MockStorageClient`: determinístico, sem rede (test/prod sem AWS).
 * - `LocalDevStorageClient`: grava os bytes em disco (`server/.dev-storage/`) e
 *   serve via `/dev-storage` do Express — desbloqueia a demo local sem S3.
 */

import { promises as fs } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { S3Client, PutObjectCommand, GetObjectCommand, HeadObjectCommand } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'

import { ApiErrors } from '../types/errors'

/** Diretório local das fotos em dev (servido pelo Express via /dev-storage). */
const DEV_STORAGE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../.dev-storage')
const DEV_STORAGE_BASE_URL = process.env.DEV_STORAGE_BASE_URL ?? 'http://localhost:4000'

export interface PresignedPutResult {
  url: string
  headers: Record<string, string>
  expiresInSeconds: number
}

export interface SignedUrlResult {
  url: string
  expiresInSeconds: number
}

export interface ObjectMeta {
  key: string
  sizeBytes: number
  contentType: string
}

export interface StorageClient {
  createPresignedPut(options: { key: string; contentType: string; sizeBytes: number }): Promise<PresignedPutResult>
  getSignedUrl(options: { key: string; expiresInSeconds: number }): Promise<SignedUrlResult>
  headObject(options: { key: string }): Promise<ObjectMeta | null>
  /** Lê os bytes do objeto (usado no confirm para magic bytes/SHA-256/phash). */
  readBytes(options: { key: string }): Promise<{ bytes: Buffer; contentType: string } | null>
}

/** Mock determinístico — sem rede, para desenvolvimento (F4 troca por S3 real). */
export class MockStorageClient implements StorageClient {
  async createPresignedPut({ key, contentType }: { key: string; contentType: string }): Promise<PresignedPutResult> {
    return {
      url: `https://mock.s3.local/presigned-put/${encodeURIComponent(key)}?X-Mock=dev`,
      headers: { 'Content-Type': contentType },
      expiresInSeconds: 300,
    }
  }

  async getSignedUrl({ key, expiresInSeconds }: { key: string; expiresInSeconds: number }): Promise<SignedUrlResult> {
    return {
      url: `https://mock.cloudfront.local/${encodeURIComponent(key)}?X-Mock-Signature=dev`,
      expiresInSeconds,
    }
  }

  async headObject({ key }: { key: string }): Promise<ObjectMeta | null> {
    return { key, sizeBytes: 0, contentType: 'image/jpeg' }
  }

  async readBytes(): Promise<{ bytes: Buffer; contentType: string } | null> {
    // Mock não tem bytes; o confirm real valida magic bytes/SHA-256 (S6).
    return { bytes: Buffer.from([]), contentType: 'image/jpeg' }
  }
}

/**
 * LocalDevStorageClient — storage de desenvolvimento SEM rede: guarda os bytes das
 * fotos em disco (`server/.dev-storage/`) e serve via rotas do Express (`/dev-storage`).
 *
 * Desbloqueia o fluxo de negócio em dev: o device faz o PUT na URL local (que funciona),
 * o confirm/pipeline leem os bytes reais, e o Gemini recebe as fotos INLINE (base64) —
 * sem depender de S3/CloudFront. A chave é `evidence/{id}.{ext}` (evidence.ts).
 */
export class LocalDevStorageClient implements StorageClient {
  private filePath(key: string): string {
    return path.join(DEV_STORAGE_DIR, key)
  }

  async createPresignedPut({ key, contentType }: { key: string; contentType: string }): Promise<PresignedPutResult> {
    return {
      url: `${DEV_STORAGE_BASE_URL}/dev-storage/${encodeURIComponent(key)}`,
      headers: { 'Content-Type': contentType },
      expiresInSeconds: 300,
    }
  }

  async getSignedUrl({ key, expiresInSeconds }: { key: string; expiresInSeconds: number }): Promise<SignedUrlResult> {
    return {
      url: `${DEV_STORAGE_BASE_URL}/dev-storage/${encodeURIComponent(key)}`,
      expiresInSeconds,
    }
  }

  async headObject({ key }: { key: string }): Promise<ObjectMeta | null> {
    try {
      const st = await fs.stat(this.filePath(key))
      return st.isFile() ? { key, sizeBytes: st.size, contentType: 'image/jpeg' } : null
    } catch {
      return null
    }
  }

  async readBytes({ key }: { key: string }): Promise<{ bytes: Buffer; contentType: string } | null> {
    try {
      const bytes = await fs.readFile(this.filePath(key))
      return { bytes, contentType: 'image/jpeg' }
    } catch {
      return null
    }
  }
}

// ---------------------------------------------------------------------------
// S3 real (S6) — AWS SDK v3, com client/presigner injetáveis para teste.
// ---------------------------------------------------------------------------

/** Assinatura mínima de `S3Client.send` (injetável em teste sem rede). */
export type S3SendLike = (command: unknown) => Promise<unknown>
/** Assinatura mínima de `getSignedUrl` (injetável em teste sem credenciais). */
export type S3PresignLike = (
  command: unknown,
  options: { expiresIn: number; signableHeaders?: Set<string> },
) => Promise<string>

export interface S3StorageClientOptions {
  /** Bucket S3; default `process.env.S3_BUCKET`. Obrigatório. */
  bucket?: string
  /** Região AWS; default `AWS_REGION`/`S3_REGION`/`AWS_DEFAULT_REGION`. */
  region?: string
  /** Cliente injetável (default: `new S3Client({ region })`). */
  client?: { send: S3SendLike }
  /** Presigner injetável (default: `getSignedUrl` do SDK). */
  presign?: S3PresignLike
}

function isNotFoundError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false
  const candidate = err as { name?: string; Code?: string; $metadata?: { httpStatusCode?: number } }
  return (
    candidate.name === 'NotFound' ||
    candidate.name === 'NoSuchKey' ||
    candidate.Code === 'NotFound' ||
    candidate.Code === 'NoSuchKey' ||
    candidate.$metadata?.httpStatusCode === 404
  )
}

/** Lê o corpo de `GetObject` (SDK v3 `transformToByteArray` ou stream async) para Buffer. */
async function bodyToBuffer(body: unknown): Promise<Buffer> {
  if (body == null) return Buffer.alloc(0)
  const maybeTransform = body as { transformToByteArray?: () => Promise<Uint8Array> }
  if (typeof maybeTransform.transformToByteArray === 'function') {
    return Buffer.from(await maybeTransform.transformToByteArray())
  }
  const asyncIterable = body as { [Symbol.asyncIterator]?: unknown }
  if (typeof asyncIterable[Symbol.asyncIterator] === 'function') {
    const chunks: Buffer[] = []
    for await (const chunk of body as AsyncIterable<Uint8Array | Buffer | string>) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array))
    }
    return Buffer.concat(chunks)
  }
  return Buffer.alloc(0)
}

/**
 * Cliente S3 real. Credenciais vêm da default provider chain do SDK — sem hard-code,
 * portanto credenciais temporárias do Student Lab (`AWS_SESSION_TOKEN`) funcionam.
 */
export class S3StorageClient implements StorageClient {
  private readonly bucket: string
  private readonly client: { send: S3SendLike }
  private readonly presign: S3PresignLike

  constructor(options: S3StorageClientOptions = {}) {
    const bucket = options.bucket ?? process.env.S3_BUCKET
    if (!bucket) {
      throw ApiErrors.internal('S3_BUCKET ausente — configure o bucket para usar o storage S3 real')
    }
    this.bucket = bucket
    const region = options.region ?? resolveAwsRegion()
    this.client = options.client ?? (new S3Client({ region }) as unknown as { send: S3SendLike })
    this.presign =
      options.presign ??
      ((command, presignOptions) =>
        getSignedUrl(this.client as unknown as S3Client, command as never, presignOptions))
  }

  async createPresignedPut({
    key,
    contentType,
  }: {
    key: string
    contentType: string
    sizeBytes: number
  }): Promise<PresignedPutResult> {
    const command = new PutObjectCommand({ Bucket: this.bucket, Key: key, ContentType: contentType })
    // Assina o header Content-Type: o device precisa enviá-lo exatamente como assinado.
    const url = await this.presign(command, { expiresIn: 300, signableHeaders: new Set(['content-type']) })
    return { url, headers: { 'Content-Type': contentType }, expiresInSeconds: 300 }
  }

  async getSignedUrl({ key, expiresInSeconds }: { key: string; expiresInSeconds: number }): Promise<SignedUrlResult> {
    const command = new GetObjectCommand({ Bucket: this.bucket, Key: key })
    const url = await this.presign(command, { expiresIn: expiresInSeconds })
    return { url, expiresInSeconds }
  }

  async headObject({ key }: { key: string }): Promise<ObjectMeta | null> {
    try {
      const result = (await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }))) as {
        ContentLength?: number
        ContentType?: string
      }
      return {
        key,
        sizeBytes: Number(result.ContentLength ?? 0),
        contentType: result.ContentType ?? 'application/octet-stream',
      }
    } catch (err) {
      if (isNotFoundError(err)) return null
      throw err
    }
  }

  async readBytes({ key }: { key: string }): Promise<{ bytes: Buffer; contentType: string } | null> {
    try {
      const result = (await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }))) as {
        Body?: unknown
        ContentType?: string
      }
      return {
        bytes: await bodyToBuffer(result.Body),
        contentType: result.ContentType ?? 'application/octet-stream',
      }
    } catch (err) {
      if (isNotFoundError(err)) return null
      throw err
    }
  }
}

// ---------------------------------------------------------------------------
// Configuração + factory
// ---------------------------------------------------------------------------

/** Região AWS a partir do ambiente (AWS_REGION > S3_REGION > AWS_DEFAULT_REGION). */
export function resolveAwsRegion(env: NodeJS.ProcessEnv = process.env): string | undefined {
  return env.AWS_REGION ?? env.S3_REGION ?? env.AWS_DEFAULT_REGION
}

/** Storage AWS configurado? Exige bucket + região (o SDK precisa da região). */
export function isAwsStorageConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env.S3_BUCKET && resolveAwsRegion(env))
}

/**
 * Seleção pura do storage (injetável/testável):
 * forceMock > test → Mock; AWS configurado → S3 real; produção sem AWS → Mock;
 * dev sem AWS → LocalDev.
 */
export function createStorageClient(env: NodeJS.ProcessEnv = process.env, forceMock = false): StorageClient {
  if (forceMock) return new MockStorageClient()
  if (env.NODE_ENV === 'test' || env.VITEST) return new MockStorageClient()
  if (isAwsStorageConfigured(env)) {
    return new S3StorageClient({ bucket: env.S3_BUCKET, region: resolveAwsRegion(env) })
  }
  if (env.NODE_ENV === 'production') return new MockStorageClient()
  return new LocalDevStorageClient()
}

let cachedStorage: StorageClient | null = null

/**
 * Factory do storage do processo. `forceMock` tem precedência (testes/injeção) e
 * NUNCA é cacheado; as demais seleções são cacheadas por processo.
 */
export function getStorageClient(forceMock = false): StorageClient {
  if (forceMock) return new MockStorageClient()
  cachedStorage ??= createStorageClient()
  return cachedStorage
}

/** `object_key` derivado: `inspections/{inspectionId}/{id}.{ext}` (schema-sql §4.5). */
export function objectKey(inspectionId: string, evidenceId: string, ext: string): string {
  return `inspections/${inspectionId}/${evidenceId}.${ext}`
}

/** Extensão a partir do content-type (default jpeg). */
export function extFromContentType(contentType: string): string {
  switch (contentType) {
    case 'image/webp':
      return 'webp'
    case 'image/png':
      return 'png'
    case 'image/heic':
      return 'heic'
    case 'image/jpeg':
    default:
      return 'jpeg'
  }
}
