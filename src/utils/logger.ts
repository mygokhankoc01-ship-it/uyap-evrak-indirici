import type { LogEntry, LogLevel } from '../types/download';

export type LogListener = (entry: LogEntry) => void;

export class Logger {
  private readonly entries: LogEntry[] = [];
  private readonly listeners = new Set<LogListener>();

  log(level: LogLevel, message: string): LogEntry {
    const entry: LogEntry = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      timestamp: new Date().toISOString(),
      level,
      message,
    };
    this.entries.push(entry);
    for (const listener of this.listeners) {
      listener(entry);
    }
    return entry;
  }

  subscribe(listener: LogListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  getEntries(): readonly LogEntry[] {
    return this.entries;
  }

  clear(): void {
    this.entries.length = 0;
  }
}
