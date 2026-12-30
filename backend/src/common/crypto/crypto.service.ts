import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

/**
 * Application-level envelope encryption for PRIVATE note content (AES-256-GCM).
 * Physical Schema §16: notes.content is encrypted before insert when privacy_level = PRIVATE.
 *
 * Ciphertext format (versioned so keys can rotate without a data migration):
 *   enc:v3:<key-id>:<iv-b64>:<tag-b64>:<ciphertext-b64>  (AAD-bound records)
 *   enc:v2:<key-id>:<iv-b64>:<tag-b64>:<ciphertext-b64>
 *   enc:v1:<iv-b64>:<tag-b64>:<ciphertext-b64>          (legacy, still readable)
 *
 * Key management (Security Architecture §13):
 *  - `NOTES_ENCRYPTION_KEY` is a dedicated 32-byte hex key, independent of the
 *    JWT signing secret. In production a missing key is a startup error: silently
 *    deriving it from JWT_SECRET would couple two unrelated secrets and make
 *    rotation impossible.
 *  - `NOTES_ENCRYPTION_KEY_PREVIOUS` (optional) keeps the old key readable while
 *    data is re-encrypted, so rotation never loses notes.
 */
@Injectable()
export class CryptoService {
  private readonly logger = new Logger(CryptoService.name);
  private readonly key: Buffer;
  private readonly keyId: string;
  private readonly previousKeys = new Map<string, Buffer>();
  /**
   * Key that pre-v2 ciphertext may have used: when NOTES_ENCRYPTION_KEY was
   * unset, v1 derived the key from JWT_SECRET. Kept read-only for compatibility.
   */
  private readonly legacyKey: Buffer | null;

  constructor(private readonly config: ConfigService) {
    const raw = config.get<string>('NOTES_ENCRYPTION_KEY');
    const isProduction = config.get<string>('NODE_ENV') === 'production';

    if (raw && /^[0-9a-fA-F]{64}$/.test(raw)) {
      this.key = Buffer.from(raw, 'hex');
    } else if (isProduction) {
      throw new Error(
        'NOTES_ENCRYPTION_KEY must be a 32-byte hex string in production (openssl rand -hex 32); ' +
          'refusing to derive it from JWT_SECRET.',
      );
    } else {
      // Development only: derive a stable key so local data survives restarts.
      this.logger.warn('NOTES_ENCRYPTION_KEY is not set — deriving a development-only key (never use in production).');
      this.key = createHash('sha256')
        .update(`dev:${raw ?? config.get<string>('JWT_SECRET', 'dev-only-secret-change-me-please-32chars')}`)
        .digest();
    }

    this.keyId = createHash('sha256').update(this.key).digest('hex').slice(0, 8);
    this.legacyKey = createHash('sha256')
      .update(config.get<string>('JWT_SECRET', 'dev-only-secret-change-me-please-32chars'))
      .digest();

    const previous = config.get<string>('NOTES_ENCRYPTION_KEY_PREVIOUS');
    if (previous && /^[0-9a-fA-F]{64}$/.test(previous)) {
      const buffer = Buffer.from(previous, 'hex');
      this.previousKeys.set(createHash('sha256').update(buffer).digest('hex').slice(0, 8), buffer);
    }
  }

  /** Identifier of the key currently used for new ciphertext. */
  get currentKeyId(): string {
    return this.keyId;
  }

  isEncrypted(value: string | null | undefined): boolean {
    return typeof value === 'string' && (value.startsWith('enc:v1:') || value.startsWith('enc:v2:') || value.startsWith('enc:v3:'));
  }

  encrypt(plain: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    const ct = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `enc:v2:${this.keyId}:${iv.toString('base64')}:${tag.toString('base64')}:${ct.toString('base64')}`;
  }

  /**
   * Encrypts a record with caller-supplied, canonical authenticated context.
   * AAD must be reconstructed from trusted server-side identifiers on reads;
   * never accept an AAD string supplied by the client as an authorization fact.
   */
  encryptBound(plain: string, aad: string): string {
    this.assertAad(aad);
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    cipher.setAAD(Buffer.from(aad, 'utf8'));
    const ct = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `enc:v3:${this.keyId}:${iv.toString('base64')}:${tag.toString('base64')}:${ct.toString('base64')}`;
  }

  /** Opens only an AAD-bound v3 envelope; authentication failures fail closed. */
  decryptBound(value: string, aad: string): string {
    this.assertAad(aad);
    if (typeof value !== 'string' || !value.startsWith('enc:v3:')) {
      throw new Error('AAD-bound ciphertext required');
    }
    const parts = value.split(':');
    if (parts.length !== 6 || parts.some((part, index) => index > 1 && part.length === 0)) {
      throw new Error('Malformed AAD-bound ciphertext');
    }
    const [, , keyId, ivB64, tagB64, ctB64] = parts;
    const key = keyId === this.keyId ? this.key : this.previousKeys.get(keyId);
    if (!key) throw new Error(`Unknown encryption key id ${keyId}; cannot decrypt bound record`);
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64'));
    decipher.setAAD(Buffer.from(aad, 'utf8'));
    decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(ctB64, 'base64')), decipher.final()]).toString('utf8');
  }

  private assertAad(aad: string): void {
    if (typeof aad !== 'string' || aad.trim().length === 0) {
      throw new Error('Non-empty canonical AAD is required');
    }
  }

  decrypt(value: string): string {
    if (typeof value === 'string' && value.startsWith('enc:v3:')) {
      throw new Error('AAD-bound ciphertext must be opened with decryptBound and its trusted context');
    }
    if (!this.isEncrypted(value)) return value;

    if (value.startsWith('enc:v2:')) {
      const [, , keyId, ivB64, tagB64, ctB64] = value.split(':');
      const key = keyId === this.keyId ? this.key : this.previousKeys.get(keyId);
      if (!key) throw new Error(`Unknown encryption key id ${keyId}; cannot decrypt note`);
      return this.open(key, ivB64, tagB64, ctB64);
    }

    // Legacy v1 ciphertext: try the current key, then the old JWT-derived key.
    const [, , ivB64, tagB64, ctB64] = value.split(':');
    try {
      return this.open(this.key, ivB64, tagB64, ctB64);
    } catch (error) {
      if (!this.legacyKey) throw error;
      return this.open(this.legacyKey, ivB64, tagB64, ctB64);
    }
  }

  /** True when the value was encrypted with a key other than the current one. */
  needsReencrypt(value: string): boolean {
    return this.isEncrypted(value) && value.startsWith('enc:v2:') && !value.startsWith(`enc:v2:${this.keyId}:`);
  }

  private open(key: Buffer, ivB64: string, tagB64: string, ctB64: string): string {
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64'));
    decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(ctB64, 'base64')), decipher.final()]).toString('utf8');
  }
}
