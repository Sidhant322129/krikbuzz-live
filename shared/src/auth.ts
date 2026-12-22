import { z } from 'zod';

/**
 * Bcrypt silently truncates inputs longer than 72 UTF-8 bytes.
 * Reject oversized passwords explicitly rather than truncating them.
 */
const MAX_BCRYPT_BYTES = 72;
const encoder = new TextEncoder();

export const userRoleSchema = z.enum(['fan', 'admin']);
export type UserRole = z.infer<typeof userRoleSchema>;

export const publicUserSchema = z.strictObject({
  id: z.string().uuid(),
  email: z.string().email(),
  name: z.string().min(1).max(120),
  role: userRoleSchema,
});
export type PublicUser = z.infer<typeof publicUserSchema>;

const normalizedEmailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(3, 'Email is required')
  .max(254, 'Email is too long')
  .email('Please enter a valid email address');

export const passwordSchema = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .refine(
    (value) => encoder.encode(value).byteLength <= MAX_BCRYPT_BYTES,
    `Password must not exceed ${MAX_BCRYPT_BYTES} bytes`,
  );

export const signupRequestSchema = z
  .object({
    email: normalizedEmailSchema,
    password: passwordSchema,
    name: z
      .string()
      .trim()
      .min(1, 'Name is required')
      .max(120, 'Name must be 120 characters or fewer'),
  })
  .strict();
export type SignupRequest = z.infer<typeof signupRequestSchema>;

export const loginRequestSchema = z
  .object({
    email: normalizedEmailSchema,
    password: z
      .string()
      .min(1, 'Password is required')
      .refine(
        (value) => encoder.encode(value).byteLength <= MAX_BCRYPT_BYTES,
        `Password must not exceed ${MAX_BCRYPT_BYTES} bytes`,
      ),
  })
  .strict();
export type LoginRequest = z.infer<typeof loginRequestSchema>;

export const authResponseSchema = z.strictObject({
  token: z.string().min(1),
  user: publicUserSchema,
});
export type AuthResponse = z.infer<typeof authResponseSchema>;
