/**
 * Page-cache control for benchmark B5 (#8): evict one file from the OS page
 * cache and report how much of it is resident, without root.
 *
 * - Linux (the EC2 box): `posix_fadvise(POSIX_FADV_DONTNEED)` drops the
 *   file's clean pages.
 * - macOS (a development machine): `msync(MS_INVALIDATE)` over a shared
 *   mapping of the file drops its pages from the unified buffer cache.
 *
 * Residency comes from `mincore` on a mapping of the file on both systems.
 * Only ever used on files the benchmark itself wrote.
 */

import { closeSync, fstatSync, fsyncSync, openSync } from 'node:fs'
import { dlopen, FFIType, ptr } from 'bun:ffi'
import process from 'node:process'

const PROT_READ = 0x1
const MAP_SHARED = 0x1
const MS_INVALIDATE = 0x2
const POSIX_FADV_DONTNEED = 4
const PAGE = process.platform === 'darwin' && process.arch === 'arm64' ? 16384 : 4096

function libc() {
  const name = process.platform === 'darwin' ? '/usr/lib/libSystem.B.dylib' : 'libc.so.6'
  return dlopen(name, {
    mmap: { args: [FFIType.ptr, FFIType.u64, FFIType.i32, FFIType.i32, FFIType.i32, FFIType.i64], returns: FFIType.ptr },
    munmap: { args: [FFIType.ptr, FFIType.u64], returns: FFIType.i32 },
    msync: { args: [FFIType.ptr, FFIType.u64, FFIType.i32], returns: FFIType.i32 },
    mincore: { args: [FFIType.ptr, FFIType.u64, FFIType.ptr], returns: FFIType.i32 },
    ...(process.platform === 'darwin' ? {} : { posix_fadvise: { args: [FFIType.i32, FFIType.i64, FFIType.i64, FFIType.i32], returns: FFIType.i32 } }),
  })
}

let lib: ReturnType<typeof libc> | undefined
const sym = () => (lib ??= libc()).symbols as unknown as {
  mmap: (addr: null, len: number, prot: number, flags: number, fd: number, off: number) => number | null
  munmap: (addr: number, len: number) => number
  msync: (addr: number, len: number, flags: number) => number
  mincore: (addr: number, len: number, vec: number) => number
  posix_fadvise?: (fd: number, off: number, len: number, advice: number) => number
}

function withMapping<T>(file: string, fn: (addr: number, length: number, fd: number) => T): T {
  const fd = openSync(file, 'r')
  try {
    const length = fstatSync(fd).size
    if (length === 0) return fn(0, 0, fd)
    const addr = sym().mmap(null, length, PROT_READ, MAP_SHARED, fd, 0)
    if (!addr || addr === -1 || addr === 0xFFFFFFFFFFFFFFFF)
      throw new Error(`mmap failed for ${file}`)
    try {
      return fn(addr, length, fd)
    }
    finally {
      sym().munmap(addr, length)
    }
  }
  finally {
    closeSync(fd)
  }
}

/** Drop `file` from the page cache. Dirty pages are written first: neither call drops them. */
export function evictFile(file: string): void {
  const sync = openSync(file, 'r')
  try {
    fsyncSync(sync)
  }
  finally {
    closeSync(sync)
  }
  if (process.platform === 'darwin') {
    withMapping(file, (addr, length) => {
      if (length && sym().msync(addr, length, MS_INVALIDATE) !== 0)
        throw new Error(`msync(MS_INVALIDATE) failed for ${file}`)
    })
    return
  }
  const fd = openSync(file, 'r')
  try {
    const rc = sym().posix_fadvise!(fd, 0, 0, POSIX_FADV_DONTNEED)
    if (rc !== 0) throw new Error(`posix_fadvise failed for ${file}: ${rc}`)
  }
  finally {
    closeSync(fd)
  }
}

/** Fraction of `file`'s pages resident in the page cache, 0 to 1. */
export function residentFraction(file: string): number {
  return withMapping(file, (addr, length) => {
    if (!length) return 1
    const pages = Math.ceil(length / PAGE)
    const vec = new Uint8Array(pages)
    if (sym().mincore(addr, length, ptr(vec)) !== 0)
      throw new Error(`mincore failed for ${file}`)
    let resident = 0
    for (const v of vec) if (v & 1) resident++
    return resident / pages
  })
}
