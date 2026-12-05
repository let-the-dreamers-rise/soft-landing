import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CHECKED_ON, CHECKED_ON_LABEL, COMPARISON_ROWS, CRITERIA } from './data';

const REPO_ROOT = fileURLToPath(new URL('../../../../../', import.meta.url));

describe('comparison data (Requirement 23.3, 23.4)', () => {
  it('covers the five required designs, with Soft Landing last and the only highlighted row', () => {
    const examples = COMPARISON_ROWS.map((r) => r.examples).join(' | ');
    for (const name of ['Aave', 'Bonzo', 'Morpho', 'Chainlink SVR', 'Euler', 'Soft Landing']) {
      expect(examples).toContain(name);
    }
    expect(COMPARISON_ROWS).toHaveLength(5);
    expect(COMPARISON_ROWS.filter((r) => r.highlight).map((r) => r.id)).toEqual(['soft-landing']);
    expect(COMPARISON_ROWS.at(-1)?.id).toBe('soft-landing');
  });

  it('answers every question in every row, and every answer cites a source from its own row', () => {
    for (const row of COMPARISON_ROWS) {
      const ids = new Set(row.sources.map((s) => s.id));
      expect(row.sources.length).toBeGreaterThan(0);
      expect(row.noteSources.length).toBeGreaterThan(0);
      for (const id of row.noteSources) expect(ids, `${row.id} note cites ${id}`).toContain(id);
      for (const c of CRITERIA) {
        const cell = row.cells[c.key];
        expect(cell.short.trim(), `${row.id}.${c.key}`).not.toBe('');
        expect(cell.detail.trim(), `${row.id}.${c.key}`).not.toBe('');
        expect(cell.sources.length, `${row.id}.${c.key} has a source`).toBeGreaterThan(0);
        for (const id of cell.sources) expect(ids, `${row.id}.${c.key} cites ${id}`).toContain(id);
      }
    }
  });

  it('links external sources over https and repo sources to files that exist', () => {
    for (const source of COMPARISON_ROWS.flatMap((r) => r.sources)) {
      if (source.href) {
        expect(new URL(source.href).protocol, source.id).toBe('https:');
      } else {
        expect(source.repoPath, source.id).toBeTruthy();
        expect(existsSync(`${REPO_ROOT}${source.repoPath}`), `${source.repoPath} exists`).toBe(true);
      }
    }
  });

  it('gives one id one source, so numbering is stable across rows', () => {
    const byId = new Map<string, string | undefined>();
    for (const source of COMPARISON_ROWS.flatMap((r) => r.sources)) {
      const key = source.href ?? source.repoPath;
      if (byId.has(source.id)) expect(byId.get(source.id), source.id).toBe(key);
      byId.set(source.id, key);
    }
  });

  it('matches docs/COMPARISON.md: same check date and every external link present', () => {
    const doc = readFileSync(`${REPO_ROOT}docs/COMPARISON.md`, 'utf8');
    const label = new Date(`${CHECKED_ON}T12:00:00Z`).toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      timeZone: 'UTC',
    });
    expect(label).toBe(CHECKED_ON_LABEL);
    expect(doc).toContain(`Sources checked: ${CHECKED_ON_LABEL}`);
    for (const source of COMPARISON_ROWS.flatMap((r) => r.sources)) {
      expect(doc, `${source.id} in COMPARISON.md`).toContain(source.href ?? source.repoPath ?? '');
    }
  });
});
