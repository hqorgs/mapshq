/**
 * What the machine was doing, once a second, while a benchmark ran (#41): a
 * search that is late because the disk is busy looks the same from outside
 * as one that waits for a processor. Reads Linux's own counters; elsewhere
 * there is nothing to read and the list stays empty.
 */
import { readFileSync } from 'node:fs'

/** The kernel's counters since it started. */
export interface MachineCounters {
  /** Processor time in ticks: all of it, idle, and idle with a read or write outstanding. */
  cpu: number
  idle: number
  waiting: number
  /** Bytes read from and written to the disks. */
  read: number
  written: number
  /** Bytes written by programs that are not on the disk yet. */
  dirty: number
}

export interface MachineSample {
  /** Milliseconds since the load began. */
  at: number
  /** Shares of all processors' time, 0 to 1. */
  busy: number
  waiting: number
  readMBps: number
  writtenMBps: number
  dirtyMB: number
}

const SECTOR = 512
const MB = 1e6
/** Whole disks: a partition's bytes are counted at its disk too. */
const DISK = /^(?:nvme\d+n\d+|sd[a-z]+|vd[a-z]+|xvd[a-z]+)$/

/** `/proc/stat`, `/proc/diskstats` and `/proc/meminfo` as counters. */
export function parseCounters(stat: string, diskstats: string, meminfo: string): MachineCounters {
  // user nice system idle iowait irq softirq steal; guest time is part of user's.
  const ticks = stat.split('\n')[0]!.trim().split(/\s+/).slice(1, 9).map(Number)
  let read = 0
  let written = 0
  for (const line of diskstats.split('\n')) {
    const cells = line.trim().split(/\s+/)
    if (!DISK.test(cells[2] ?? '')) continue
    read += Number(cells[5]) * SECTOR
    written += Number(cells[9]) * SECTOR
  }
  return {
    cpu: ticks.reduce((sum, n) => sum + n, 0),
    idle: ticks[3]!,
    waiting: ticks[4]!,
    read,
    written,
    dirty: Number(/^Dirty:\s+(\d+) kB$/m.exec(meminfo)?.[1] ?? 0) * 1024,
  }
}

/** What happened between two readings `seconds` apart. */
export function machineSample(before: MachineCounters, after: MachineCounters, seconds: number, at: number): MachineSample {
  const cpu = Math.max(1, after.cpu - before.cpu)
  const idle = after.idle - before.idle
  const waiting = after.waiting - before.waiting
  return {
    at,
    busy: Math.max(0, cpu - idle - waiting) / cpu,
    waiting: waiting / cpu,
    readMBps: (after.read - before.read) / MB / seconds,
    writtenMBps: (after.written - before.written) / MB / seconds,
    dirtyMB: after.dirty / MB,
  }
}

function readCounters(): MachineCounters | null {
  try {
    return parseCounters(readFileSync('/proc/stat', 'utf8'), readFileSync('/proc/diskstats', 'utf8'), readFileSync('/proc/meminfo', 'utf8'))
  }
  catch {
    return null
  }
}

/** Watches the machine until stopped. */
export function watchMachine(everyMs = 1000): { stop: () => MachineSample[] } {
  const startedAt = performance.now()
  const samples: MachineSample[] = []
  let last = readCounters()
  let lastAt = startedAt
  const timer = last && setInterval(() => {
    const now = readCounters()
    const at = performance.now()
    if (now && last) samples.push(machineSample(last, now, (at - lastAt) / 1000, at - startedAt))
    last = now
    lastAt = at
  }, everyMs)
  return {
    stop: () => {
      if (timer) clearInterval(timer)
      return samples
    },
  }
}
