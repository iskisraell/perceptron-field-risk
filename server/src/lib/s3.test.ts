/**
 * s3.test.ts — seleção do StorageClient + S3StorageClient real (S6).
 *
 * Sem rede e sem credenciais: o cliente AWS e o presigner são INJETADOS, então a
 * suíte verifica comandos (PutObject/GetObject/HeadObject), headers e expiração de
 * forma determinística.
 */

import { describe, expect, it } from 'vitest'

import {
  S3StorageClient,
  MockStorageClient,
  LocalDevStorageClient,
  createStorageClient,
  isAwsStorageConfigured,
  resolveAwsRegion,
} from './s3'

const fakeClient = { send: async () => ({}) }
const fakePresign = async () => 'https://signed.example/object'

describe('createStorageClient — seleção determinística', () => {
  it('forceMock sempre vence', () => {
    expect(createStorageClient({ NODE_ENV: 'production', S3_BUCKET: 'b', AWS_REGION: 'r' }, true)).toBeInstanceOf(
      MockStorageClient,
    )
  })

  it('NODE_ENV=test usa Mock mesmo com AWS configurado', () => {
    expect(createStorageClient({ NODE_ENV: 'test', S3_BUCKET: 'b', AWS_REGION: 'r' })).toBeInstanceOf(MockStorageClient)
  })

  it('VITEST também usa Mock', () => {
    expect(createStorageClient({ VITEST: 'true' })).toBeInstanceOf(MockStorageClient)
  })

  it('dev com região + bucket usa S3 real', () => {
    expect(createStorageClient({ NODE_ENV: 'development', S3_BUCKET: 'b', AWS_REGION: 'sa-east-1' })).toBeInstanceOf(
      S3StorageClient,
    )
  })

  it('dev sem AWS usa LocalDev', () => {
    expect(createStorageClient({ NODE_ENV: 'development' })).toBeInstanceOf(LocalDevStorageClient)
  })

  it('produção sem AWS usa Mock', () => {
    expect(createStorageClient({ NODE_ENV: 'production' })).toBeInstanceOf(MockStorageClient)
  })
})

describe('isAwsStorageConfigured / resolveAwsRegion', () => {
  it('exige bucket + região', () => {
    expect(isAwsStorageConfigured({ S3_BUCKET: 'b' })).toBe(false)
    expect(isAwsStorageConfigured({ AWS_REGION: 'r' })).toBe(false)
    expect(isAwsStorageConfigured({ S3_BUCKET: 'b', S3_REGION: 'r' })).toBe(true)
  })

  it('resolve região na ordem AWS_REGION > S3_REGION > AWS_DEFAULT_REGION', () => {
    expect(resolveAwsRegion({ S3_REGION: 's3', AWS_DEFAULT_REGION: 'def' })).toBe('s3')
    expect(resolveAwsRegion({ AWS_REGION: 'aws', S3_REGION: 's3' })).toBe('aws')
    expect(resolveAwsRegion({})).toBeUndefined()
  })
})

describe('S3StorageClient — presign/comandos/leitura', () => {
  it('exige S3_BUCKET', () => {
    const previous = process.env.S3_BUCKET
    delete process.env.S3_BUCKET
    try {
      expect(() => new S3StorageClient({ region: 'sa-east-1' })).toThrow()
    } finally {
      if (previous !== undefined) process.env.S3_BUCKET = previous
    }
  })

  it('createPresignedPut assina PutObject com Content-Type e 300s', async () => {
    const commands: Array<{ name: string; input: Record<string, unknown> }> = []
    const presign = async (command: unknown, options: { expiresIn: number }) => {
      const cmd = command as { constructor: { name: string }; input: Record<string, unknown> }
      commands.push({ name: cmd.constructor.name, input: cmd.input })
      expect(options.expiresIn).toBe(300)
      return 'https://signed.example/put'
    }
    const s3 = new S3StorageClient({ bucket: 'my-bucket', region: 'sa-east-1', client: fakeClient, presign })

    const result = await s3.createPresignedPut({ key: 'evidence/e1.jpeg', contentType: 'image/jpeg', sizeBytes: 10 })

    expect(result.url).toBe('https://signed.example/put')
    expect(result.headers).toEqual({ 'Content-Type': 'image/jpeg' })
    expect(result.expiresInSeconds).toBe(300)
    expect(commands[0]!.name).toBe('PutObjectCommand')
    expect(commands[0]!.input).toMatchObject({ Bucket: 'my-bucket', Key: 'evidence/e1.jpeg', ContentType: 'image/jpeg' })
  })

  it('getSignedUrl assina GetObject com a expiração pedida', async () => {
    const commands: Array<{ name: string; input: Record<string, unknown> }> = []
    const presign = async (command: unknown, options: { expiresIn: number }) => {
      const cmd = command as { constructor: { name: string }; input: Record<string, unknown> }
      commands.push({ name: cmd.constructor.name, input: cmd.input })
      expect(options.expiresIn).toBe(600)
      return 'https://signed.example/get'
    }
    const s3 = new S3StorageClient({ bucket: 'my-bucket', region: 'sa-east-1', client: fakeClient, presign })

    const result = await s3.getSignedUrl({ key: 'evidence/e1.jpeg', expiresInSeconds: 600 })

    expect(result).toEqual({ url: 'https://signed.example/get', expiresInSeconds: 600 })
    expect(commands[0]!.name).toBe('GetObjectCommand')
    expect(commands[0]!.input).toMatchObject({ Bucket: 'my-bucket', Key: 'evidence/e1.jpeg' })
  })

  it('headObject devolve sizeBytes/contentType do HeadObject', async () => {
    const commands: string[] = []
    const client = {
      send: async (command: unknown) => {
        commands.push((command as { constructor: { name: string } }).constructor.name)
        return { ContentLength: 1234, ContentType: 'image/png' }
      },
    }
    const s3 = new S3StorageClient({ bucket: 'b', region: 'r', client, presign: fakePresign })

    expect(await s3.headObject({ key: 'evidence/e1.png' })).toEqual({
      key: 'evidence/e1.png',
      sizeBytes: 1234,
      contentType: 'image/png',
    })
    expect(commands[0]).toBe('HeadObjectCommand')
  })

  it('headObject devolve null em 404', async () => {
    const client = {
      send: async () => {
        throw Object.assign(new Error('not found'), { name: 'NotFound', $metadata: { httpStatusCode: 404 } })
      },
    }
    const s3 = new S3StorageClient({ bucket: 'b', region: 'r', client, presign: fakePresign })
    expect(await s3.headObject({ key: 'missing' })).toBeNull()
  })

  it('readBytes materializa o corpo para Buffer', async () => {
    const client = {
      send: async () => ({
        Body: { transformToByteArray: async () => new Uint8Array([1, 2, 3, 4]) },
        ContentType: 'image/png',
      }),
    }
    const s3 = new S3StorageClient({ bucket: 'b', region: 'r', client, presign: fakePresign })

    const result = await s3.readBytes({ key: 'evidence/e1.png' })
    expect(result?.bytes.equals(Buffer.from([1, 2, 3, 4]))).toBe(true)
    expect(result?.contentType).toBe('image/png')
  })

  it('readBytes devolve null em NoSuchKey', async () => {
    const client = {
      send: async () => {
        throw Object.assign(new Error('missing'), { name: 'NoSuchKey' })
      },
    }
    const s3 = new S3StorageClient({ bucket: 'b', region: 'r', client, presign: fakePresign })
    expect(await s3.readBytes({ key: 'missing' })).toBeNull()
  })
})
