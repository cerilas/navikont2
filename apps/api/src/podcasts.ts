import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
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

export const podcastDirectory = join(import.meta.dirname, '../podcasts')
const manifest = JSON.parse(readFileSync(join(podcastDirectory, 'podcasts.json'), 'utf8'))
// Staging's original synthetic lessons predate podcast support. Never infer a match by title alone.
const previewText = new Map([
  ['M1-D1', 'c0c5bfd771dfb56cc07673dc0bb26dce736862be6234cb02a04645f9658e34f2'],
  ['M1-D2', 'cdfd6d0aa6dffa60d5fb244fa4b5ebe95063356d1581be32e63b3cda7f540ba1'],
  ['M1-D3', '562078e3d4556a5bdd2ad56c852072347f1b9b6334b7228b70e23cc73e8634c4'],
  ['M4-CORE', '3fb9967de22aba750ffe3f0e1e3edb8081841ec476ef909a58dff658571e6ea9'],
])
const bundled = new Map<string, Podcast>()
for (const key of previewText.keys()) {
  const p = manifest[key]
  const wav = readFileSync(join(podcastDirectory, `${key}.wav`))
  if (!validPodcast(p) || wav.length !== p.bytes || createHash('sha256').update(wav).digest('hex') !== p.sha256) {
    throw new Error(`Invalid public podcast: ${key}`)
  }
  bundled.set(key, p)
}

export function publicPodcastFile(key: string) {
  return bundled.has(key) ? join(podcastDirectory, `${key}.wav`) : null
}

export function publicPodcastPath(key: string, digest: string) {
  return bundled.get(key)?.sha256 === digest ? `/podcasts/${key}.wav` : null
}

type LessonVersion = {
  content_key: string; version: number; environment: string; sha256: string; podcast: Podcast | null
  blockers: string[]; approved_by: string | null; approved_at: Date | null
}

export function lessonPodcast(v: LessonVersion, privateMedia: boolean): Podcast | null {
  const key = v.content_key
  if (v.environment === 'staging' && v.version === 1 && v.blockers.length && !v.podcast && previewText.get(key) === v.sha256) {
    return bundled.get(key) ?? null
  }
  if (v.blockers.length || !v.approved_by || !v.approved_at || !validPodcast(v.podcast)) return null
  return privateMedia || publicPodcastPath(key, v.podcast.sha256) ? v.podcast : null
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
