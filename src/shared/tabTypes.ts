import type { ModuleId } from './types';
import type { NavHistoryState, NavLocation } from './navigationEngine';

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

export interface ClosedTabItem extends TabItem {
  history?: NavHistoryState;
}

export type TabOperatingMode = 'active-desktop' | 'background' | 'full-exit';

export type WindowClosePreference = 'minimize-to-tray' | 'background-service' | 'exit-completely';
