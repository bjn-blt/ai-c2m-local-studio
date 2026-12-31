import type { ChildProcess } from 'node:child_process';

export function startTestServer(
  port?: number,
  pluginDirs?: string,
): Promise<{ url: string; startupMs: number; process: ChildProcess; stop(): Promise<void> }>;
