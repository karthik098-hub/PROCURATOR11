import type { ModuleId } from './types';
import type { NavLocation } from './navigationEngine';

export interface TabItem {
  id: string;
  title: string;
  moduleId: ModuleId;
  location: NavLocation;
  isPinned: boolean;
  isSuspended: boolean;
  lastActiveAt: number;
  hasUnsavedChanges?: boolean;
}

export type TabOperatingMode = 'active-desktop' | 'background' | 'full-exit';

export type WindowClosePreference = 'minimize-to-tray' | 'background-service' | 'exit-completely';
