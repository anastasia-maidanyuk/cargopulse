import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { env } from '../config/env.js';
import { query } from '../db/pool.js';
import { badRequest, notFound } from './http-error.js';

/** Files are addressed by a relative key such as "documents/12/waybill-CP-1001.pdf". */
export interface FileStorage {
  save(key: string, data: Buffer, contentType: string): Promise<void>;
  read(key: string): Promise<Buffer>;
  remove(key: string): Promise<void>;
}

function assertSafeKey(key: string) {
  if (!/^[\w\-./]+$/.test(key) || key.includes('..') || key.startsWith('/')) throw badRequest('Invalid file key');
}

class LocalStorage implements FileStorage {
  private readonly root = path.resolve(env.STORAGE_DIR);

  async save(key: string, data: Buffer) {
    assertSafeKey(key);
    const file = path.join(this.root, key);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, data);
  }

  async read(key: string) {
    assertSafeKey(key);
    try {
      return await readFile(path.join(this.root, key));
    } catch {
      throw notFound('File not found');
    }
  }

  async remove(key: string) {
    assertSafeKey(key);
    await rm(path.join(this.root, key), { force: true });
  }
}

class S3Storage implements FileStorage {
  private readonly client = new S3Client({
    region: env.S3_REGION,
    endpoint: env.S3_ENDPOINT,
    forcePathStyle: !!env.S3_ENDPOINT,
    credentials: { accessKeyId: env.S3_ACCESS_KEY_ID!, secretAccessKey: env.S3_SECRET_ACCESS_KEY! },
  });
  private readonly bucket = env.S3_BUCKET!;

  async save(key: string, data: Buffer, contentType: string) {
    assertSafeKey(key);
    await this.client.send(new PutObjectCommand({ Bucket: this.bucket, Key: key, Body: data, ContentType: contentType }));
  }

  async read(key: string) {
    assertSafeKey(key);
    try {
      const res = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
      return Buffer.from(await res.Body!.transformToByteArray());
    } catch {
      throw notFound('File not found');
    }
  }

  async remove(key: string) {
    assertSafeKey(key);
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }
}

/** Files in the stored_files table: no disk or outside service is needed, they live as long as the database. */
class DatabaseStorage implements FileStorage {
  async save(key: string, data: Buffer, contentType: string) {
    assertSafeKey(key);
    await query(
      `INSERT INTO stored_files (key, content, content_type, size) VALUES ($1, $2, $3, $4)
       ON CONFLICT (key) DO UPDATE SET content = EXCLUDED.content, content_type = EXCLUDED.content_type,
         size = EXCLUDED.size, created_at = now()`,
      [key, data, contentType, data.length]
    );
  }

  async read(key: string) {
    assertSafeKey(key);
    const [row] = await query<{ content: Buffer }>('SELECT content FROM stored_files WHERE key = $1', [key]);
    if (!row) throw notFound('File not found');
    return row.content;
  }

  async remove(key: string) {
    assertSafeKey(key);
    await query('DELETE FROM stored_files WHERE key = $1', [key]);
  }
}

const drivers = { local: LocalStorage, s3: S3Storage, database: DatabaseStorage };
export const storage: FileStorage = new drivers[env.STORAGE_DRIVER]();
