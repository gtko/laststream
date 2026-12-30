import type { R2Bucket } from '@cloudflare/workers-types';
import type { MetaAdmin } from '../../admin/cache-types.js';
import type { MetaBlob, MetaBlobStore } from '../../lt/meta.js';
import { fichePrefix, legacyKey } from '../../lt/meta-policy.js';
import type { RowBlob, RowBlobStore } from '../../lt/rows.js';

export function createR2MetaBlobs(bucket: R2Bucket): MetaBlobStore {
  return {
    async get(key) {
      const object = await bucket.get(key);
      if (object === null) return undefined;
      const etag = object.customMetadata?.etag;
      const expiresAt = Number(object.customMetadata?.expiresAt);
      if (etag === undefined || !Number.isFinite(expiresAt)) return undefined;
      const ttl = Number(object.customMetadata?.ttl);
      return { body: await object.text(), etag, expiresAt, ttl: Number.isFinite(ttl) ? ttl : 0 };
    },
    async put(key, blob: MetaBlob) {
      await bucket.put(key, blob.body, {
        httpMetadata: { contentType: 'application/json; charset=utf-8' },
        customMetadata: { etag: blob.etag, expiresAt: String(blob.expiresAt), ttl: String(blob.ttl), schema: '2' },
      });
    },
  };
}

export function createR2RowBlobs(bucket: R2Bucket): RowBlobStore {
  return {
    async get(key) {
      const object = await bucket.get(key);
      if (object === null) return undefined;
      const etag = object.customMetadata?.etag;
      const generatedAt = Number(object.customMetadata?.generatedAt);
      if (etag === undefined || !Number.isFinite(generatedAt)) return undefined;
      return { body: await object.text(), etag, generatedAt };
    },
    async put(key, blob: RowBlob) {
      await bucket.put(key, blob.body, {
        httpMetadata: { contentType: 'application/json; charset=utf-8' },
        customMetadata: { etag: blob.etag, generatedAt: String(blob.generatedAt) },
      });
    },
  };
}

const LIST_PAGE = 1000;

export function createR2MetaAdmin(bucket: R2Bucket): MetaAdmin {
  return {
    async deleteFiche(kind, tmdbId) {
      const prefix = fichePrefix(kind, tmdbId);
      let deleted = 0;
      let cursor: string | undefined;
      do {
        const page = await bucket.list({ prefix, limit: LIST_PAGE, ...(cursor === undefined ? {} : { cursor }) });
        const keys = page.objects.map((object) => object.key);
        if (keys.length > 0) {
          await bucket.delete(keys);
          deleted += keys.length;
        }
        cursor = page.truncated ? page.cursor : undefined;
      } while (cursor !== undefined);
      const legacy = legacyKey(kind, tmdbId);
      const found = await bucket.list({ prefix: legacy, limit: 1 });
      if (found.objects.some((object) => object.key === legacy)) {
        await bucket.delete([legacy]);
        deleted += 1;
      }
      return deleted;
    },
  };
}
