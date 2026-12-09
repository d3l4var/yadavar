import { ConfigService } from '@nestjs/config';
import { corsOrigin, jwtSecret } from './security';

const config = (env: Record<string, string | undefined>) => ({ get: (key: string) => env[key] }) as unknown as ConfigService;

describe('security config', () => {
  describe('jwtSecret', () => {
    it('returns a configured secret of sufficient length', () => {
      const secret = 'a'.repeat(40);
      expect(jwtSecret(config({ JWT_SECRET: secret }))).toBe(secret);
    });

    it('refuses to start in production without a real secret', () => {
      expect(() => jwtSecret(config({ NODE_ENV: 'production' }))).toThrow(/JWT_SECRET/);
      expect(() => jwtSecret(config({ NODE_ENV: 'production', JWT_SECRET: 'short' }))).toThrow(/JWT_SECRET/);
    });

    it('falls back to the development key outside production', () => {
      expect(jwtSecret(config({ NODE_ENV: 'development' }))).toMatch(/dev-only/);
    });
  });

  describe('corsOrigin', () => {
    it('uses the explicit allow-list from CORS_ORIGINS', () => {
      expect(corsOrigin(config({ CORS_ORIGINS: 'https://a.example, https://b.example' }))).toEqual([
        'https://a.example',
        'https://b.example',
      ]);
    });

    it('denies cross-origin in production when no allow-list is configured', () => {
      expect(corsOrigin(config({ NODE_ENV: 'production' }))).toBe(false);
    });

    it('allows the Vite dev server outside production', () => {
      expect(corsOrigin(config({ NODE_ENV: 'development' }))).toContain('http://localhost:5173');
    });
  });
});
