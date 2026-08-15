import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  DEFAULT_UI_THEME_PRESET,
  UI_THEME_PRESET_OPTIONS,
  normalizeUiThemePreset,
} from '../src/services/uiThemeConfig.mjs';

const appSource = readFileSync(new URL('../src/app.mjs', import.meta.url), 'utf8');

describe('ui theme config', () => {
  it('defines the supported public presets', () => {
    assert.deepEqual(UI_THEME_PRESET_OPTIONS, ['classic', 'editorial']);
    assert.equal(DEFAULT_UI_THEME_PRESET, 'classic');
  });

  it('normalizes unknown presets back to classic', () => {
    assert.equal(normalizeUiThemePreset('editorial'), 'editorial');
    assert.equal(normalizeUiThemePreset('CLASSIC'), 'classic');
    assert.equal(normalizeUiThemePreset('weird'), 'classic');
    assert.equal(normalizeUiThemePreset(''), 'classic');
  });

  it('mounts the public ui route in the app entry', () => {
    assert.equal(appSource.includes("app.use('/api/ui', uiRoutes);"), true);
  });
});
