import { ConfigService } from '@nestjs/config';

const DEV_FALLBACK_SECRET = 'dev-only-secret-change-me-please-32chars';
const MIN_SECRET_LENGTH = 32;

/**
 * Single source of truth for the JWT signing key.
 * Production must supply a real secret — silently falling back to the well-known
 * development key would let anyone mint valid tokens (Security Architecture §11).
 */
export function jwtSecret(config: ConfigService): string {
  const secret = config.get<string>('JWT_SECRET')?.trim();
  const isProduction = config.get<string>('NODE_ENV') === 'production';
  if (!secret || secret.length < MIN_SECRET_LENGTH) {
    if (isProduction) {
      throw new Error(`JWT_SECRET must be set to at least ${MIN_SECRET_LENGTH} characters in production`);
    }
    return DEV_FALLBACK_SECRET;
  }
  return secret;
}

/**
 * CORS policy: an explicit allow-list from CORS_ORIGINS wins; otherwise the
 * deployed SPA is same-origin (nginx) and cross-origin access is denied.
 * Development reflects the request origin so the Vite dev server works.
 */
export function corsOrigin(config: ConfigService): string[] | false {
  const raw = config.get<string>('CORS_ORIGINS')?.trim();
  if (raw) {
    const list = raw
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean);
    return list.length ? list : false;
  }
  if (config.get<string>('NODE_ENV') === 'production') return false;
  return ['http://localhost:5173', 'http://127.0.0.1:5173'];
}
