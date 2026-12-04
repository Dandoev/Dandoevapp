// Test environment: safe dummy values so modules that read settings at import time load.
// No real services are contacted — network calls are mocked in the tests that need them.
import crypto from 'node:crypto';
import { vi } from 'vitest';

// Keep test output readable: the app logger becomes a silent stub.
vi.mock('@/lib/logger', () => {
  const noop = () => {};
  const log = { info: noop, warn: noop, error: noop, debug: noop, child: () => log };
  return { default: log, createRequestLogger: () => log };
});

process.env.FIELD_ENCRYPTION_KEY ||= crypto.randomBytes(32).toString('base64');
process.env.NEXT_PUBLIC_SUPABASE_URL ||= 'https://test.supabase.co';
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||= 'test-anon-key';
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'test-service-role-key';
process.env.DATABASE_URL ||= 'postgresql://test:test@localhost:5432/test';
process.env.LOG_LEVEL ||= 'silent';
