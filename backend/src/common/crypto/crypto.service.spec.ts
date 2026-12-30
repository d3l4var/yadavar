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

  it('marks current ciphertext with the enc:v2 prefix', () => {
    expect(svc.encrypt('x').startsWith('enc:v2:')).toBe(true);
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

  it('round-trips an AAD-bound envelope', () => {
    const aad = 'env=prod|user=u1|label=medical|record=r1|scope=reminder|schema=1';
    const encrypted = svc.encryptBound('sensitive value', aad);
    expect(encrypted.startsWith('enc:v3:')).toBe(true);
    expect(svc.isEncrypted(encrypted)).toBe(true);
    expect(svc.decryptBound(encrypted, aad)).toBe('sensitive value');
  });

  it('uses a fresh nonce for AAD-bound envelopes', () => {
    const aad = 'env=test|user=u1|record=r1|scope=profile|schema=1';
    expect(svc.encryptBound('same', aad)).not.toBe(svc.encryptBound('same', aad));
  });

  it('rejects a bound envelope when any authenticated context differs', () => {
    const encrypted = svc.encryptBound('sensitive value', 'user=u1|record=r1|scope=profile');
    expect(() => svc.decryptBound(encrypted, 'user=u2|record=r1|scope=profile')).toThrow();
    expect(() => svc.decryptBound(encrypted, 'user=u1|record=r2|scope=profile')).toThrow();
    expect(() => svc.decryptBound(encrypted, 'user=u1|record=r1|scope=assistant')).toThrow();
  });

  it('does not allow generic decrypt to bypass AAD verification', () => {
    const encrypted = svc.encryptBound('sensitive value', 'user=u1|record=r1');
    expect(() => svc.decrypt(encrypted)).toThrow(/decryptBound/);
  });

  it('rejects tampered AAD-bound ciphertext', () => {
    const encrypted = svc.encryptBound('sensitive value', 'user=u1|record=r1');
    const parts = encrypted.split(':');
    parts[4] = Buffer.from('tampered').toString('base64');
    expect(() => svc.decryptBound(parts.join(':'), 'user=u1|record=r1')).toThrow();
  });

  it('rejects missing AAD and non-v3 values in the bound API', () => {
    expect(() => svc.encryptBound('x', '  ')).toThrow(/AAD/);
    expect(() => svc.decryptBound('plain', 'user=u1')).toThrow(/AAD-bound ciphertext/);
  });

  it('returns plaintext unchanged when decrypting a non-encrypted value', () => {
    expect(svc.decrypt('plain')).toBe('plain');
  });
});
