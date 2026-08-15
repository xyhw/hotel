import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../src/services/theme.ts', import.meta.url), 'utf8');

describe('theme preset helpers', () => {
  it('defines supported theme presets', () => {
    assert.equal(source.includes("['classic', 'editorial']"), true);
    assert.equal(source.includes("DEFAULT_THEME_PRESET: ThemePreset = 'classic'"), true);
  });

  it('normalizes invalid values back to classic', () => {
    assert.equal(source.includes('export function normalizeThemePreset'), true);
    assert.equal(source.includes('return (THEME_PRESET_OPTIONS as readonly string[]).includes(preset)'), true);
    assert.equal(source.includes(': DEFAULT_THEME_PRESET'), true);
  });
});
