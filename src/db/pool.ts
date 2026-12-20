import pg from 'pg'
import type { KolomWajib } from '../validasi'

const { Pool } = pg
export type PoolDb = pg.Pool

export type AnggotaRow = {
  nomor: string
  wa_id: string | null
  nama_kontak: string | null
  nama_lengkap: string | null
  tanggal_lahir: string | null
  alamat: string | null
  plat: string | null
  tipe_warna_unit: string | null
  status: string
  aktif_di_grup: boolean
  kekurangan: KolomWajib[]
  diperbarui_pada: string
}

export type RingkasanDb = {
  total: number
  aktif_di_grup: number
  per_status: { status: string; jumlah: number }[]
  kurang_per_kolom: Record<KolomWajib, number>
}

export type PeristiwaRow = {
  id: string
  terjadi_pada: string
  nomor: string | null
  wa_id: string | null
  jenis: 'masuk' | 'keluar'
  nama_lengkap: string | null
  nama_kontak: string | null
}

export type PesanChatRow = {
  arah: 'masuk' | 'keluar'
  isi: string
  terjadi_pada: string
}

export const SELECT_ANGGOTA = `
  select
    nomor,
    wa_id,
    nama_kontak,
    nama_lengkap,
    to_char(tanggal_lahir, 'YYYY-MM-DD') as tanggal_lahir,
    alamat,
    plat,
    tipe_warna_unit,
    status,
    aktif_di_grup,
    kekurangan,
    diperbarui_pada::text as diperbarui_pada
  from anggota
`

function perluSsl(databaseUrl: string): boolean {
  const rendah = databaseUrl.toLowerCase()
  if (rendah.includes('sslmode=disable') || rendah.includes('ssl=false')) return false
  if (rendah.includes('sslmode=require') || rendah.includes('sslmode=verify')) return true
  try {
    const parsed = new URL(databaseUrl)
    const host = parsed.hostname.toLowerCase()
    const lokal = host === 'localhost' || host === '127.0.0.1' || host === 'postgres' || !host.includes('.')
    return !lokal
  } catch {
    return false
  }
}

export function buatPool(databaseUrl: string): PoolDb {
  const sslAktif = perluSsl(databaseUrl)
  const connectionString = databaseUrl
    .replace(/([?&])channel_binding=[^&]*&?/g, '$1')
    .replace(/([?&])sslmode=[^&]*&?/g, '$1')
    .replace(/[?&]$/, '')
  return new Pool({
    connectionString,
    ...(sslAktif ? { ssl: { rejectUnauthorized: false } } : {}),
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
  })
}

export async function cekKesehatanDb(pool: PoolDb): Promise<boolean> {
  try {
    await pool.query('select 1')
    return true
  } catch {
    return false
  }
}
