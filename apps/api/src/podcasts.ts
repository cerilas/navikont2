import { createHash } from 'node:crypto'
import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'

export type Podcast = {
  title: string; locale: 'tr-TR'; sha256: string; bytes: number; duration: number; starts: number[]; captions: string[]
}
export type PodcastSigner = (tenant: string, digest: string) => Promise<string>

export function validPodcast(p: Podcast | null): p is Podcast {
  return !!p && p.locale === 'tr-TR' && typeof p.title === 'string' && !!p.title.trim() &&
    /^[a-f0-9]{64}$/.test(p.sha256) && Number.isSafeInteger(p.bytes) && p.bytes > 44 && p.bytes <= 16 * 1024 * 1024 &&
    Number.isSafeInteger(p.duration) && p.duration > 0 && Array.isArray(p.starts) && p.starts[0] === 0 &&
    Array.isArray(p.captions) && p.captions.length === p.starts.length && p.captions.every(s =>
      typeof s === 'string' && !!s.trim() && !/\{\{|\bOAB\b|klinisyen/i.test(s)) &&
    p.starts.every((ms, i) => Number.isSafeInteger(ms) && ms < p.duration && (!i || ms > p.starts[i - 1]!))
}

// Only the import process has write access. The API needs GetObject on its own environment prefix.
export function podcastStore(env: NodeJS.ProcessEnv) {
  const { MEDIA_ENDPOINT: endpoint, MEDIA_BUCKET: bucket, MEDIA_REGION: region,
    MEDIA_ACCESS_KEY_ID: accessKeyId, MEDIA_SECRET_ACCESS_KEY: secretAccessKey, APP_ENV: stage } = env
  if (!endpoint && !bucket && !region && !accessKeyId && !secretAccessKey) return null
  if (!endpoint || !bucket || !region || !accessKeyId || !secretAccessKey || !stage || new URL(endpoint).protocol !== 'https:') {
    throw new Error('Incomplete or invalid private media configuration')
  }
  const client = new S3Client({ region, endpoint, forcePathStyle: true, credentials: { accessKeyId, secretAccessKey } })
  const object = (tenant: string, digest: string) => ({ Bucket: bucket, Key: `${stage}/${tenant}/podcasts/${digest}.wav` })
  return {
    sign: (tenant: string, digest: string) => getSignedUrl(client, new GetObjectCommand(object(tenant, digest)), { expiresIn: 120 }),
    async upload(tenant: string, audio: Buffer, digest: string) {
      if (createHash('sha256').update(audio).digest('hex') !== digest) throw new Error('Recording checksum mismatch')
      const location = object(tenant, digest)
      try {
        await client.send(new PutObjectCommand({ ...location, Body: audio, ContentType: 'audio/wav',
          CacheControl: 'private, no-store', IfNoneMatch: '*' }))
      } catch (error: any) {
        if (error?.$metadata?.httpStatusCode !== 412) throw error
      }
      const stored = await client.send(new GetObjectCommand(location))
      if (!stored.Body || stored.ContentLength !== audio.length ||
        createHash('sha256').update(await stored.Body.transformToByteArray()).digest('hex') !== digest) {
        throw new Error('Stored recording did not match')
      }
    },
  }
}
