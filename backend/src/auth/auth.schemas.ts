import { z } from 'zod';
import { IanaTimezone } from '../common/validation/iana-timezone';

export const RegisterSchema = z.object({
  email: z.string().email().max(255),
  password: z.string().min(8).max(128),
  display_name: z.string().max(100).optional(),
  timezone: IanaTimezone.optional(),
  locale: z.string().max(10).optional(),
});

export const LoginSchema = z.object({
  email: z.string().email().max(255),
  password: z.string().min(1).max(128),
});

export const RefreshSchema = z.object({
  refresh_token: z.string().min(10),
});

export const ChangePasswordSchema = z.object({
  current_password: z.string().min(1).max(128),
  new_password: z.string().min(8).max(128),
});

export type RegisterInput = z.infer<typeof RegisterSchema>;
export type LoginInput = z.infer<typeof LoginSchema>;
