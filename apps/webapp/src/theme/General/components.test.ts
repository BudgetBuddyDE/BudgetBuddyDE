import type {Components, Theme} from '@mui/material/styles';
import {components} from './components';

const theme = {
  shape: {borderRadius: 8},
  spacing: (value: number) => `${value * 8}px`,
} as Theme;

function resolveOverride(value: unknown): Record<string, unknown> {
  if (typeof value === 'function') {
    return (value as (args: {theme: Theme}) => Record<string, unknown>)({theme});
  }
  return value as Record<string, unknown>;
}

function getStyleOverride(component: keyof Components<Theme>, slot: string): Record<string, unknown> {
  const entry = components[component] as {styleOverrides?: Record<string, unknown>} | undefined;
  return resolveOverride(entry?.styleOverrides?.[slot]);
}

describe('theme component squircle corner shape', () => {
  it.each([
    ['MuiPaper', 'root'],
    ['MuiCard', 'root'],
    ['MuiButton', 'root'],
    ['MuiChip', 'root'],
    ['MuiIconButton', 'root'],
    ['MuiToggleButton', 'root'],
    ['MuiOutlinedInput', 'root'],
    ['MuiFilledInput', 'root'],
    ['MuiTooltip', 'tooltip'],
    ['MuiAccordion', 'root'],
    ['MuiAlert', 'root'],
  ] as const)('sets squircle on %s.%s', (component, slot) => {
    expect(getStyleOverride(component, slot)).toMatchObject({cornerShape: 'squircle'});
  });

  it('sets squircle on function-valued autocomplete option and preserves borderRadius', () => {
    expect(getStyleOverride('MuiAutocomplete', 'option')).toEqual({
      borderRadius: expect.any(Number),
      cornerShape: 'squircle',
    });
  });

  it('sets squircle on function-valued menu item and preserves borderRadius', () => {
    expect(getStyleOverride('MuiMenuItem', 'root')).toEqual({
      borderRadius: expect.any(Number),
      cornerShape: 'squircle',
    });
  });

  it('sets squircle on toggle button group selectors and preserves borderRadius', () => {
    const root = getStyleOverride('MuiToggleButtonGroup', 'root');
    const grouped = root['& .MuiToggleButtonGroup-grouped'] as Record<string, unknown>;
    expect(grouped).toMatchObject({cornerShape: 'squircle'});
    expect(grouped['&:not(:first-of-type)']).toMatchObject({borderRadius: expect.any(Number)});
    expect(grouped['&:first-of-type']).toMatchObject({borderRadius: expect.any(Number)});
  });

  it('sets squircle on the OutlinedInput notched outline selector', () => {
    const root = getStyleOverride('MuiOutlinedInput', 'root');
    expect(root['& .MuiOutlinedInput-notchedOutline']).toMatchObject({cornerShape: 'squircle'});
  });

  it('keeps the chip default props', () => {
    const entry = components.MuiChip as {defaultProps?: Record<string, unknown>} | undefined;
    expect(entry?.defaultProps).toMatchObject({size: 'small'});
  });
});
