import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const sql = readFileSync(join(process.cwd(), 'ops/db/diagnostics-no-inherit.sql'), 'utf8');
const code = sql
  .split('\n')
  .filter((line) => !line.trim().startsWith('--'))
  .join('\n');

describe('ops/db/diagnostics-no-inherit.sql', () => {
  it('defaults to a read-only check and only applies on request', () => {
    expect(code).toContain('\\set mode check');
    expect(code).toMatch(/mode = 'apply'/);
  });

  it('only narrows the target role memberships', () => {
    expect(code).toContain('WITH INHERIT FALSE, SET FALSE');
    expect(code).not.toMatch(/\bDROP\s+ROLE\b/i);
    expect(code).not.toMatch(/\bCREATE\s+ROLE\b/i);
    expect(code).not.toMatch(/\bALTER\s+ROLE\b/i);
    expect(code.match(/\bGRANT\s+%I/g)).toHaveLength(1);
    expect(code).not.toMatch(/\bGRANT\s+(?!%I)[A-Za-z_]+\s+(ON|TO)\b/);
    expect(code).not.toMatch(/\bBYPASSRLS\b|\bSUPERUSER\b/i);
  });

  it('refuses a privileged target and a grant made by another role', () => {
    expect(code).toContain('rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb');
    expect(code).toContain('run as that role');
  });

  it('carries no credentials or connection strings', () => {
    expect(sql).not.toMatch(/postgres(ql)?:\/\//i);
    expect(sql).not.toMatch(/password/i);
  });
});
