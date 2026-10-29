/**
 * A leitura da máquina (M11; ADR-051 ponto 3): CPU, memória e disco da VPS INTEIRA, não só dos contêineres. Dentro do contêiner do updater,
 * `/proc/stat` e `/proc/meminfo` mostram o host (não são isolados por namespace), e o disco é o da pasta de instalação montada (a mesma partição
 * das imagens e do banco na VPS). Só leitura.
 */
import { readFileSync } from 'node:fs';
import { statfs } from 'node:fs/promises';
import { cpus, freemem, totalmem } from 'node:os';

export interface CpuTimes {
  idle: number;
  total: number;
}

export function cpuTimes(): CpuTimes {
  let idle = 0;
  let total = 0;
  for (const cpu of cpus()) {
    const t = cpu.times;
    idle += t.idle;
    total += t.user + t.nice + t.sys + t.idle + t.irq;
  }
  return { idle, total };
}

/** A CPU ocupada entre duas leituras, em % (0 a 100, duas casas). */
export function cpuPercent(before: CpuTimes, after: CpuTimes): number {
  const total = after.total - before.total;
  if (total <= 0) return 0;
  const busy = total - (after.idle - before.idle);
  return Math.min(100, Math.max(0, Math.round((busy / total) * 10_000) / 100));
}

/** Memória em uso: `MemTotal - MemAvailable` (o cache que o kernel devolve não conta), ou o que o Node vê. */
export function memory(meminfo = '/proc/meminfo'): { used: number; total: number } {
  try {
    const text = readFileSync(meminfo, 'utf8');
    const kb = (key: string): number | null => {
      const m = new RegExp(`^${key}:\\s+(\\d+) kB`, 'm').exec(text);
      return m?.[1] === undefined ? null : Number(m[1]) * 1024;
    };
    const total = kb('MemTotal');
    const available = kb('MemAvailable');
    if (total !== null && available !== null && total > 0) {
      return { used: Math.max(0, Math.min(total, total - available)), total };
    }
  } catch {
    /* fora do Linux: o que o Node vê */
  }
  const total = totalmem();
  return { used: Math.max(0, total - freemem()), total };
}

export async function disk(path: string): Promise<{ used: number; total: number }> {
  const s = await statfs(path);
  const total = s.blocks * s.bsize;
  const used = Math.max(0, (s.blocks - s.bavail) * s.bsize);
  return { used: Math.min(used, total), total: Math.max(total, 1) };
}
