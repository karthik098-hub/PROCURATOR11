/**
 * Centralized official Procurator branding asset definitions.
 * Always preserves the original official shield emblem without redesign or regeneration.
 */

export const PROCURATOR_APP_NAME = 'PROCURATOR';
export const PROCURATOR_TAGLINE = 'One Workspace. Complete Control.';

/** Primary stable packaged branding asset (exact official 1254x1254 PNG) */
export const PROCURATOR_LOGO_SRC = '/assets/branding/procurator-logo.png';

/** Secondary verified packaged fallback asset (identical official PNG used as app icon) */
export const PROCURATOR_LOGO_FALLBACK_SRC = '/icon.png';

/** Relative filesystem paths inside the application bundle / workspace */
export const PROCURATOR_LOGO_RELATIVE_PATHS = [
  'public/assets/branding/procurator-logo.png',
  'dist/assets/branding/procurator-logo.png',
  'public/icon.png',
  'dist/icon.png',
] as const;
