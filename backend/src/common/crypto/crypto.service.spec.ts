import { ConfigService } from '@nestjs/config';
import { CryptoService } from './crypto.service';

function service(env: Record<string, string> = {}) {
  return new CryptoService({ get: (k: string, d?: any) => env[k] ?? d } as unknown as ConfigService);
}

describe('CryptoService', () => {
  const svc = service({ NOTES_ENCRYPTION_KEY: 'a'.repeat(64) });

  it('round-trips plaintext', () => {
    const enc = svc.encrypt('یادداشت خصوصی');
    expect(enc).not.toContain('یادداشت');
    expect(svc.decrypt(enc)).toBe('یادداشت خصوصی');
  });

  it('marks ciphertext with the enc:v1 prefix', () => {
    expect(svc.isEncrypted(svc.encrypt('x'))).toBe(true);
    expect(svc.isEncrypted('plain text')).toBe(false);
  });

  it('produces a different ciphertext each time (random IV)', () => {
    expect(svc.encrypt('same')).not.toBe(svc.encrypt('same'));
  });

  it('rejects tampered ciphertext', () => {
    const enc = svc.encrypt('secret');
    const parts = enc.split(':');
    parts[4] = Buffer.from('tampered').toString('base64');
    expect(() => svc.decrypt(parts.join(':'))).toThrow();
  });

  it('returns plaintext unchanged when decrypting a non-encrypted value', () => {
    expect(svc.decrypt('plain')).toBe('plain');
  });
});
