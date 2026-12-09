import { createHash } from 'node:crypto';
import { CONFIDENCE_FLOOR, decideChangeSetStatus, effectiveAutonomy } from './autonomy';
import { CryptoService } from '../common/crypto/crypto.service';

/** Autonomy Gateway: risk must override the user's policy (Security §9). */
describe('effectiveAutonomy', () => {
  const base = { autonomy: 'AUTO' as const, hasConflict: false, confidence: 0.95, impact: 'LOW' as const };

  it('keeps AUTO for a safe, confident, conflict-free change', () => {
    expect(effectiveAutonomy(base)).toBe('AUTO');
  });

  it('downgrades AUTO to USER_APPROVAL when the move conflicts', () => {
    expect(effectiveAutonomy({ ...base, hasConflict: true })).toBe('USER_APPROVAL');
  });

  it('downgrades AUTO when confidence is below the floor', () => {
    expect(effectiveAutonomy({ ...base, confidence: CONFIDENCE_FLOOR - 0.01 })).toBe('USER_APPROVAL');
  });

  it('downgrades AUTO for a HIGH impact change', () => {
    expect(effectiveAutonomy({ ...base, impact: 'HIGH' })).toBe('USER_APPROVAL');
  });

  it('downgrades SUGGEST as well — suggestions are not approvals', () => {
    expect(effectiveAutonomy({ ...base, autonomy: 'SUGGEST', hasConflict: true })).toBe('USER_APPROVAL');
  });

  it('never upgrades a policy — USER_APPROVAL stays USER_APPROVAL', () => {
    expect(effectiveAutonomy({ ...base, autonomy: 'USER_APPROVAL' })).toBe('USER_APPROVAL');
  });

  it('keeps FORBIDDEN forbidden regardless of risk', () => {
    expect(effectiveAutonomy({ ...base, autonomy: 'FORBIDDEN' })).toBe('FORBIDDEN');
    expect(effectiveAutonomy({ ...base, autonomy: 'FORBIDDEN', hasConflict: true })).toBe('FORBIDDEN');
  });

  it('a conflicting change set can never be AUTO_APPROVED', () => {
    const levels = [
      effectiveAutonomy(base),
      effectiveAutonomy({ ...base, hasConflict: true }),
    ];
    expect(decideChangeSetStatus(levels)).toBe('PENDING_USER');
  });
});

/** Encryption: dedicated key, versioned ciphertext, rotation support. */
describe('CryptoService', () => {
  const KEY_A = 'a'.repeat(64);
  const KEY_B = 'b'.repeat(64);
  const config = (values: Record<string, string | undefined>) =>
    ({ get: (k: string, fallback?: string) => values[k] ?? fallback }) as never;

  it('writes versioned ciphertext carrying the key id', () => {
    const crypto = new CryptoService(config({ NOTES_ENCRYPTION_KEY: KEY_A, NODE_ENV: 'production' }));
    const value = crypto.encrypt('secret');

    expect(value.startsWith('enc:v2:')).toBe(true);
    expect(value.split(':')[2]).toBe(crypto.currentKeyId);
    expect(crypto.currentKeyId).toHaveLength(8);
    expect(crypto.decrypt(value)).toBe('secret');
  });

  it('refuses to run in production without a dedicated key', () => {
    expect(() => new CryptoService(config({ NODE_ENV: 'production', JWT_SECRET: 'x'.repeat(40) }))).toThrow(/NOTES_ENCRYPTION_KEY/);
  });

  it('derives a development key when none is configured', () => {
    const crypto = new CryptoService(config({ NODE_ENV: 'development', JWT_SECRET: 'dev-secret' }));
    expect(crypto.decrypt(crypto.encrypt('x'))).toBe('x');
  });

  it('still decrypts legacy v1 ciphertext written with the JWT-derived key', () => {
    const jwt = 'legacy-jwt-secret';
    const legacyKey = createHash('sha256').update(jwt).digest();
    // hand-build a v1 payload exactly like the old implementation did
    const { createCipheriv, randomBytes } = require('node:crypto') as typeof import('node:crypto');
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', legacyKey, iv);
    const ct = Buffer.concat([cipher.update('قدیمی', 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    const legacy = `enc:v1:${iv.toString('base64')}:${tag.toString('base64')}:${ct.toString('base64')}`;

    const crypto = new CryptoService(config({ NOTES_ENCRYPTION_KEY: KEY_B, JWT_SECRET: jwt, NODE_ENV: 'production' }));
    expect(crypto.decrypt(legacy)).toBe('قدیمی');
  });

  it('reads data encrypted with the previous key after rotation', () => {
    const old = new CryptoService(config({ NOTES_ENCRYPTION_KEY: KEY_A, NODE_ENV: 'production' }));
    const rotated = new CryptoService(
      config({ NOTES_ENCRYPTION_KEY: KEY_B, NOTES_ENCRYPTION_KEY_PREVIOUS: KEY_A, NODE_ENV: 'production' }),
    );

    const value = old.encrypt('rotating');
    expect(rotated.decrypt(value)).toBe('rotating');
    expect(rotated.needsReencrypt(value)).toBe(true);
    expect(rotated.needsReencrypt(rotated.encrypt('fresh'))).toBe(false);
  });

  it('rejects ciphertext from an unknown key id', () => {
    const crypto = new CryptoService(config({ NOTES_ENCRYPTION_KEY: KEY_A, NODE_ENV: 'production' }));
    expect(() => crypto.decrypt('enc:v2:deadbeef:aXY=:dGFn:Y3Q=')).toThrow(/Unknown encryption key/);
  });
});
