/**
 * Kitchen table theme for Binventory (AR Systems brand colors).
 * Extends Astryx neutral; token values sampled from the AR Systems brand
 * guide Kitchen table set: cream #f6f5f0, pale #fcf1c4, yellow #f2ce2f,
 * olive #796407, green #1f6b4f, deep #233e28, ink #1c241e.
 * Build after every edit: npx astryx theme build src/themes/kitchen-table/kitchenTableTheme.ts
 */
import {defineTheme} from '@astryxdesign/core/theme';
import {neutralTheme} from '@astryxdesign/theme-neutral';

export const kitchenTableTheme = defineTheme({
  name: 'kitchen-table',
  extends: neutralTheme,

  typography: {
    scale: {base: 16, ratio: 1.2},
    body: {
      family: 'Archivo',
      fallbacks: '"Segoe UI", ui-sans-serif, system-ui, sans-serif',
    },
    heading: {weight: 'semibold', weights: {1: 'semibold', 2: 'semibold'}},
    code: {
      family: 'IBM Plex Mono',
      fallbacks: 'SFMono-Regular, Menlo, Consolas, monospace',
    },
  },

  radius: {base: 4, multiplier: 1},

  tokens: {
    // Surfaces
    '--color-background-body': ['#f6f5f0', '#16241a'],
    '--color-background-surface': ['#ffffff', '#233e28'],
    '--color-background-card': ['#ffffff', '#233e28'],
    '--color-background-popover': ['#ffffff', '#233e28'],
    '--color-background-muted': ['#efece2', '#2a4a33'],
    '--color-background-inverted': ['#233e28', '#f6f5f0'],
    // Text
    '--color-text-primary': ['#1c241e', '#f6f5f0'],
    '--color-text-secondary': ['#4f5a52', '#c9d4c9'],
    '--color-text-accent': ['#1f6b4f', '#8fd0ae'],
    // Accent = brand green (action/confirmation)
    '--color-accent': ['#1f6b4f', '#2f8a64'],
    '--color-on-accent': ['#ffffff', '#ffffff'],
    // Borders: warm ruled lines
    '--color-border': ['#ddd6c2', '#3d5c46'],
    '--color-border-emphasized': ['#c9bd9c', '#4d7057'],
    '--color-border-control': ['#c9bd9c', '#4d7057'],
    // Status: green success, yellow/olive warning, red error (stock states)
    '--color-success': ['#1f6b4f', '#2f8a64'],
    '--color-on-success': ['#ffffff', '#ffffff'],
    '--color-success-muted': ['#e4efe9', '#24402e'],
    '--color-warning': ['#f2ce2f', '#f2ce2f'],
    '--color-on-warning': ['#796407', '#796407'],
    '--color-warning-muted': ['#fcf1c4', '#4a3f10'],
    '--color-error': ['#b3261e', '#e5736a'],
    '--color-on-error': ['#ffffff', '#ffffff'],
    '--color-error-muted': ['#f9e3e1', '#4a211d'],
    '--color-info': ['#1f6b4f', '#8fd0ae'],
    '--color-on-info': ['#ffffff', '#16241a'],
    '--color-info-muted': ['#e4efe9', '#24402e'],
    // Status text/icon/border tokens (Banner, Badge, field status)
    '--color-text-success': ['#1f6b4f', '#8fd0ae'],
    '--color-text-warning': ['#796407', '#f2ce2f'],
    '--color-text-error': ['#b3261e', '#e5736a'],
    '--color-text-info': ['#1f6b4f', '#8fd0ae'],
    '--color-icon-success': ['#1f6b4f', '#8fd0ae'],
    '--color-icon-warning': ['#796407', '#f2ce2f'],
    '--color-icon-error': ['#b3261e', '#e5736a'],
    '--color-icon-info': ['#1f6b4f', '#8fd0ae'],
    '--color-border-success': ['#9dc9b2', '#2f8a64'],
    '--color-border-warning': ['#e3c94f', '#796407'],
    '--color-border-error': ['#e0a49e', '#b3261e'],
    '--color-border-info': ['#9dc9b2', '#2f8a64'],
    '--color-on-success-muted': ['#233e28', '#e4efe9'],
    '--color-on-warning-muted': ['#796407', '#fcf1c4'],
    '--color-on-error-muted': ['#7a1a14', '#f9e3e1'],
    '--color-on-info-muted': ['#233e28', '#e4efe9'],
    // Focus ring follows the accent
    '--focus-outline-color': 'var(--color-accent)',
    '--focus-outline-offset': '2px',
    // Control heights: 44px+ touch targets
    '--size-element-sm': '36px',
    '--size-element-md': '44px',
    '--size-element-lg': '48px',
    // Flat radii: 6px controls, 8px surfaces
    '--radius-inner': '4px',
    '--radius-element': '6px',
    '--radius-container': '8px',
    '--radius-page': '16px',
    // Flat: no drop shadows in the app chrome
    '--shadow-low': 'none',
    '--shadow-med': 'none',
    '--shadow-high': 'none',
  },
});
