import type { NoteDocumentPayload } from './types';

export type AppInactivityOption = 0 | 1 | 5 | 10 | 15 | 30 | -1; // 0 = immediate on leaving foreground, -1 = never
export type VaultInactivityOption = 1 | 2 | 5 | 10 | -1; // -1 = manual only

export interface SecurityConfig {
  appLockEnabled: boolean;
  lockOnStartup: boolean;
  appInactivityMinutes: AppInactivityOption;
  lockOnSleep: boolean;
  lockOnMinimize: boolean;
  lockShortcut: string;
  vaultEnabled: boolean;
  vaultUsesSeparatePin: boolean;
  vaultHasPassphrase: boolean;
  vaultInactivityMinutes: VaultInactivityOption;
  vaultLockOnLeave: boolean;
  vaultLockOnSleep: boolean;
  appRecoveryEnabled: boolean;
  vaultRecoveryEnabled: boolean;
  updatedAt: string;
}

export interface RateLimitState {
  failedAttempts: number;
  cooldownRemainingSec: number;
  cooldownUntilMs: number;
}

export interface SecurityStatus {
  config: SecurityConfig;
  appLocked: boolean;
  vaultLocked: boolean;
  vaultSessionEpoch: number;
  appRateLimit: RateLimitState;
  vaultRateLimit: RateLimitState;
  recoveryRateLimit: RateLimitState;
  platformCapabilities: {
    runtime: 'local-web-server';
    hasOsKeychainDpapi: boolean;
    hasNativeSleepHook: boolean;
    hasVisibilityInactivityDetection: boolean;
    hasMultiTabSync: boolean;
  };
}

export interface LockScreenAppearance {
  workspaceLabel: string;
  activeThemeId: string;
  resolvedMode: 'dark' | 'light';
  tokens: Record<string, string>;
  fontSize: 'compact' | 'normal' | 'comfortable';
  density: 'compact' | 'normal' | 'comfortable';
}

export interface SafeNoteFolder {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface SafeNoteAttachment {
  id: string;
  safeNoteId: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  createdAt: string;
  deletedAt: string | null;
}

export interface SafeNoteRecord {
  id: string;
  folderId: string | null;
  title: string;
  pinned: boolean;
  tags: string[];
  parentNoteId: string | null;
  parentBoxId: string | null;
  sharedContentId: string | null;
  document: NoteDocumentPayload;
  plainTextExcerpt: string;
  attachments: SafeNoteAttachment[];
  revision: number;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface MoveToSafeAnalysis {
  noteId: string;
  title: string;
  isChildNote: boolean;
  parentNoteId: string | null;
  parentTitle: string | null;
  linkedChildNotes: Array<{ id: string; title: string; boxId: string }>;
  inboundLinkedNotes: Array<{ id: string; title: string }>;
  outboundLinkedNotes: Array<{ id: string; title: string }>;
  existingBackupsCount: number;
  warnings: string[];
}

export interface EncryptedSafeExportBundle {
  format: 'procurator-safe-export-v1';
  exportedAt: string;
  encrypted: true;
  noteCount: number;
  folderCount: number;
  attachmentCount: number;
  envelopes: Array<{
    id: string;
    formatVersion: number;
    kdfAlgo: string;
    kdfParamsJson: string;
    saltB64: string;
    cipherAlgo: string;
    nonceB64: string;
    tagB64: string;
    ciphertextB64: string;
    aadVersion: number;
  }>;
  folders: Array<Record<string, unknown>>;
  sharedContents: Array<Record<string, unknown>>;
  notes: Array<Record<string, unknown>>;
  attachments: Array<Record<string, unknown> & { encryptedBlobB64: string }>;
  checksumSha256: string;
}

export const DEFAULT_SECURITY_CONFIG: SecurityConfig = {
  appLockEnabled: false,
  lockOnStartup: true,
  appInactivityMinutes: 5,
  lockOnSleep: true,
  lockOnMinimize: false,
  lockShortcut: 'Ctrl+Alt+L',
  vaultEnabled: false,
  vaultUsesSeparatePin: false,
  vaultHasPassphrase: false,
  vaultInactivityMinutes: 2,
  vaultLockOnLeave: true,
  vaultLockOnSleep: true,
  appRecoveryEnabled: false,
  vaultRecoveryEnabled: false,
  updatedAt: new Date(0).toISOString(),
};
