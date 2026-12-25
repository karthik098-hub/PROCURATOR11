import fs from 'node:fs';
import path from 'node:path';
import type { PublicScheduleCachePayload } from '../shared/types';
import {
  getWindowsTaskSchedulerStatus,
  processDueSchedulesHeadless,
  removeWindowsScheduledTask,
  sendWindowsToastViaPowerShell,
  syncWindowsTaskScheduler,
} from './notificationHelperCore';

function parseArgValue(args: string[], flag: string): string | null {
  const idx = args.indexOf(flag);
  if (idx >= 0 && idx + 1 < args.length) {
    return args[idx + 1];
  }
  return null;
}

function resolveDefaultDataDir(): string {
  if (process.env.PROCURATOR_DATA_DIR && process.env.PROCURATOR_DATA_DIR.trim()) {
    return path.resolve(process.env.PROCURATOR_DATA_DIR.trim());
  }
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || path.join(process.env.USERPROFILE || process.cwd(), 'AppData', 'Roaming');
    return path.join(appData, 'Procurator');
  }
  return path.resolve(process.cwd(), 'procurator-data');
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const dataDir = path.resolve(parseArgValue(args, '--data-dir') || resolveDefaultDataDir());
  const selfScriptPath = path.resolve(process.argv[1] || __filename);

  if (args.includes('--trigger')) {
    const res = await processDueSchedulesHeadless({ dataDir });
    console.log(JSON.stringify({ ok: true, mode: 'trigger', ...res }));
    return;
  }

  if (args.includes('--sync-task')) {
    const cachePath = path.join(dataDir, 'notification-schedule-cache.json');
    if (!fs.existsSync(cachePath)) {
      const removed = await removeWindowsScheduledTask(dataDir);
      console.log(JSON.stringify({ ok: true, synced: removed.ok, action: 'deleted', taskName: removed.taskName, nextRunAtUtcMs: null }));
      return;
    }
    const payload = JSON.parse(fs.readFileSync(cachePath, 'utf8')) as PublicScheduleCachePayload;
    const syncRes = await syncWindowsTaskScheduler({
      dataDir,
      payload,
      nodeExePath: process.execPath,
      helperScriptPath: selfScriptPath,
    });
    console.log(JSON.stringify({ ok: syncRes.synced, ...syncRes }));
    return;
  }

  if (args.includes('--remove-task')) {
    const removed = await removeWindowsScheduledTask(dataDir);
    console.log(JSON.stringify(removed));
    return;
  }

  if (args.includes('--task-status')) {
    const status = await getWindowsTaskSchedulerStatus(dataDir);
    console.log(JSON.stringify({ ...status, helperExists: fs.existsSync(selfScriptPath) }));
    return;
  }

  if (args.includes('--test-toast')) {
    const title = parseArgValue(args, '--title') || 'Procurator Test Notification';
    const body = parseArgValue(args, '--body') || 'Windows offline toast delivery check.';
    const res = await sendWindowsToastViaPowerShell({
      id: 'sched-test-immediate',
      alarmRequestCode: 1,
      profileKey: 'default',
      module: 'test',
      sourceType: 'test',
      entityId: 'offline-test',
      occurrenceKey: 'test',
      offsetMinutes: 0,
      revision: 1,
      status: 'scheduled',
      scheduledAtUtcMs: Date.now(),
      intendedAtUtcMs: Date.now(),
      localDate: '',
      localTime: '',
      snoozedUntilUtcMs: null,
      preciseTiming: true,
      isRecurring: false,
      recurrenceSpec: null,
      priority: 'high',
      channelId: 'procurator_reminders',
      publicTitle: title,
      publicBody: body,
      deepLinkRoute: 'settings:notifications',
      canMarkDone: false,
      soundEnabled: true,
      quietExempt: true,
      updatedAt: new Date().toISOString(),
    });
    console.log(JSON.stringify(res));
    if (!res.ok) process.exitCode = 1;
    return;
  }

  console.error('Usage: notification-helper [--trigger | --sync-task | --task-status | --remove-task | --test-toast] --data-dir <dir>');
  process.exitCode = 2;
}

main().catch((err) => {
  console.error('[notification-helper] fatal:', err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
