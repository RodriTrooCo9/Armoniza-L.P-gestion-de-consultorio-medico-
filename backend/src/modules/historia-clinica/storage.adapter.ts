import { BadRequestException, Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';

export const STORAGE_ADAPTER = Symbol('CLINICAL_STORAGE_ADAPTER');

export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024; // 10 MB

export const ALLOWED_ATTACHMENT_MIMES = [
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
] as const;

export type AllowedAttachmentMimeType = (typeof ALLOWED_ATTACHMENT_MIMES)[number];

const MIME_TO_EXTENSION: Readonly<Record<AllowedAttachmentMimeType, string>> = Object.freeze({
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
});

const SAFE_STORAGE_KEY_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(pdf|jpg|png|webp)$/i;

export interface StorageSaveInput {
  storageKey: string;
  buffer: Buffer;
}

/**
 * Puerto de almacenamiento de adjuntos clínicos (ADR-001).
 * Permite migrar de volumen local Docker a S3/MinIO sin alterar la lógica de negocio.
 */
export interface StorageAdapter {
  save(input: StorageSaveInput): Promise<void>;
  read(storageKey: string): Promise<Buffer>;
  exists(storageKey: string): Promise<boolean>;
}

export function isAllowedAttachmentMimeType(
  mimeType: string,
): mimeType is AllowedAttachmentMimeType {
  return (ALLOWED_ATTACHMENT_MIMES as readonly string[]).includes(mimeType);
}

/**
 * Verifica que los magic bytes reales del buffer coincidan con el tipo MIME declarado.
 * Previene carga de ejecutables, HTML, scripts o archivos con extensión/MIME falsificados.
 */
export function validateAttachmentMagicBytes(
  mimeType: AllowedAttachmentMimeType,
  buffer: Buffer,
): boolean {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    return false;
  }

  switch (mimeType) {
    case 'application/pdf':
      // %PDF-
      return (
        buffer.length >= 5 &&
        buffer[0] === 0x25 &&
        buffer[1] === 0x50 &&
        buffer[2] === 0x44 &&
        buffer[3] === 0x46 &&
        buffer[4] === 0x2d
      );

    case 'image/jpeg':
      // FF D8 FF
      return (
        buffer.length >= 3 &&
        buffer[0] === 0xff &&
        buffer[1] === 0xd8 &&
        buffer[2] === 0xff
      );

    case 'image/png':
      // 89 50 4E 47 0D 0A 1A 0A
      return (
        buffer.length >= 8 &&
        buffer[0] === 0x89 &&
        buffer[1] === 0x50 &&
        buffer[2] === 0x4e &&
        buffer[3] === 0x47 &&
        buffer[4] === 0x0d &&
        buffer[5] === 0x0a &&
        buffer[6] === 0x1a &&
        buffer[7] === 0x0a
      );

    case 'image/webp':
      // RIFF....WEBP
      return (
        buffer.length >= 12 &&
        buffer[0] === 0x52 &&
        buffer[1] === 0x49 &&
        buffer[2] === 0x46 &&
        buffer[3] === 0x46 &&
        buffer[8] === 0x57 &&
        buffer[9] === 0x45 &&
        buffer[10] === 0x42 &&
        buffer[11] === 0x50
      );

    default:
      return false;
  }
}

export function computeSha256(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex');
}

export function generateStorageKey(mimeType: AllowedAttachmentMimeType): string {
  return `${randomUUID()}.${MIME_TO_EXTENSION[mimeType]}`;
}

export function assertSafeStorageKey(storageKey: string): void {
  if (!SAFE_STORAGE_KEY_REGEX.test(storageKey)) {
    throw new BadRequestException('Clave de almacenamiento inválida');
  }
}

export function sanitizeOriginalFilename(rawFilename: string): string {
  const baseName = path.basename(rawFilename.replace(/\\/g, '/'));
  const cleaned = baseName
    .replace(/[\r\n\t\0"'<>|:*?/\\]/g, '_')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned || cleaned === '.' || cleaned === '..') {
    return 'adjunto-clinico';
  }
  return cleaned.slice(0, 255);
}

@Injectable()
export class LocalDiskStorageAdapter implements StorageAdapter {
  private readonly baseDir: string;

  constructor(@Optional() config?: ConfigService) {
    const configuredDir =
      config?.get<string>('ATTACHMENTS_STORAGE_DIR') ??
      process.env.ATTACHMENTS_STORAGE_DIR ??
      path.resolve(process.cwd(), 'uploads');
    this.baseDir = path.resolve(configuredDir);
  }

  private resolveSafePath(storageKey: string): string {
    assertSafeStorageKey(storageKey);
    const resolvedPath = path.resolve(this.baseDir, storageKey);
    if (!resolvedPath.startsWith(this.baseDir + path.sep)) {
      throw new BadRequestException('Ruta de almacenamiento fuera del volumen permitido');
    }
    return resolvedPath;
  }

  async save(input: StorageSaveInput): Promise<void> {
    const targetPath = this.resolveSafePath(input.storageKey);
    await fs.mkdir(this.baseDir, { recursive: true });
    // flag 'wx' garantiza escritura exclusiva sin sobrescribir adjuntos existentes
    await fs.writeFile(targetPath, input.buffer, { flag: 'wx', mode: 0o600 });
  }

  async read(storageKey: string): Promise<Buffer> {
    const targetPath = this.resolveSafePath(storageKey);
    return fs.readFile(targetPath);
  }

  async exists(storageKey: string): Promise<boolean> {
    const targetPath = this.resolveSafePath(storageKey);
    try {
      await fs.access(targetPath);
      return true;
    } catch {
      return false;
    }
  }
}
