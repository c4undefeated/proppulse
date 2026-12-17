/**
 * scripts/write-deploy-config.mjs: the deploy must stop (before any upload) unless MIGRATE_TOKEN,
 * SYNC_TOKEN and SESSION_SECRET are set, long enough and independent; the generated config never
 * derives one secret from another and keeps the HTTP sync trigger off.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const script = join(__dirname, '../../scripts/write-deploy-config.mjs');
const hex = (c: string) => c.repeat(64);
const base = {
  DB_HOST: 'localhost',
  DB_NAME: 'pp',
  DB_USER: 'pp',
  DB_PASS: "p'a$s\\word",
  MIGRATE_TOKEN: hex('a'),
  SYNC_TOKEN: hex('b'),
  SESSION_SECRET: hex('c'),
};

function run(env: Record<string, string | undefined>) {
  const out = join(mkdtempSync(join(tmpdir(), 'ppcfg-')), 'config.php');
  const clean: Record<string, string> = { PATH: process.env.PATH ?? '' };
  for (const [k, v] of Object.entries(env)) if (v !== undefined) clean[k] = v;
  try {
    const stdout = execFileSync(process.execPath, [script, out], { env: clean, encoding: 'utf8', stdio: 'pipe' });
    return { code: 0, stdout, stderr: '', config: readFileSync(out, 'utf8') };
  } catch (e) {
    const err = e as { status: number; stdout: string; stderr: string };
    return { code: err.status, stdout: err.stdout, stderr: err.stderr, config: '' };
  }
}

describe('write-deploy-config', () => {
  it('writes all three independent secrets and keeps the HTTP sync off', () => {
    const r = run(base);
    expect(r.code).toBe(0);
    expect(r.config).toContain(`define('MIGRATE_TOKEN', '${hex('a')}')`);
    expect(r.config).toContain(`define('SYNC_TOKEN', '${hex('b')}')`);
    expect(r.config).toContain(`define('SESSION_SECRET', '${hex('c')}')`);
    expect(r.config).toContain("define('SYNC_ALLOW_HTTP', false)");
    expect(r.config).not.toMatch(/hash\(|MIGRATE_TOKEN \./);
    // never prints a secret
    expect(r.stdout + r.stderr).not.toContain(hex('a'));
    expect(r.stdout + r.stderr).not.toContain(hex('c'));
  });

  for (const k of ['MIGRATE_TOKEN', 'SYNC_TOKEN', 'SESSION_SECRET'] as const) {
    it(`fails when ${k} is missing`, () => {
      const r = run({ ...base, [k]: undefined });
      expect(r.code).toBe(1);
      expect(r.stderr).toContain(k);
    });
    it(`fails when ${k} is shorter than 32 characters`, () => {
      const r = run({ ...base, [k]: 'x'.repeat(31) });
      expect(r.code).toBe(1);
      expect(r.stderr).toContain(k);
    });
  }

  it('refuses reused secrets (sync token = migrate token)', () => {
    const r = run({ ...base, SYNC_TOKEN: base.MIGRATE_TOKEN });
    expect(r.code).toBe(1);
    expect(r.stderr).toMatch(/must be different/);
    expect(r.stderr).not.toContain(hex('a'));
  });

  it('refuses a session secret that contains the migrate token', () => {
    const r = run({ ...base, SESSION_SECRET: base.MIGRATE_TOKEN + 'x' });
    expect(r.code).toBe(1);
  });

  it('escapes quotes and backslashes in values', () => {
    const r = run(base);
    expect(r.config).toContain("define('DB_PASS', 'p\\'a$s\\\\word')");
  });
});
