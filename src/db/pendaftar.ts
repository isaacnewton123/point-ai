import type pg from 'pg'
import type { AnggotaRow, PoolDb } from './pool'

export type StatusPendaftar = 'menunggu' | 'disetujui' | 'ditolak'

export type PendaftarRow = {
  nomor: string
  nama_lengkap: string
  tanggal_lahir: string
  alamat: string
  plat: string
  tipe_warna_unit: string
  status: StatusPendaftar
  dibuat_pada: string
  diperbarui_pada: string
}

export type PendaftarInput = {
  nomor: string
  nama_lengkap: string
  tanggal_lahir: string
  alamat: string
  plat: string
  tipe_warna_unit: string
}

export type PendaftarWebResult = {
  sudahDisetujui: boolean
  langsungAktif: boolean
  nomor: string
  nama_lengkap: string
  status: string
}

const RETURNING_ANGGOTA = `
  nomor, wa_id, nama_kontak, nama_lengkap,
  to_char(tanggal_lahir, 'YYYY-MM-DD') as tanggal_lahir,
  alamat, plat, tipe_warna_unit, status, aktif_di_grup, kekurangan,
  diperbarui_pada::text as diperbarui_pada
`

export async function daftarPendaftar(
  pool: PoolDb,
  status: StatusPendaftar = 'menunggu',
  limit = 20,
): Promise<PendaftarRow[]> {
  const res = await pool.query<PendaftarRow>(
    `
    select nomor, nama_lengkap, to_char(tanggal_lahir, 'YYYY-MM-DD') as tanggal_lahir,
      alamat, plat, tipe_warna_unit, status,
      dibuat_pada::text as dibuat_pada, diperbarui_pada::text as diperbarui_pada
    from pendaftar
    where status = $1
    order by dibuat_pada desc
    limit $2
    `,
    [status, limit],
  )
  return res.rows
}

async function promosikanBarisPendaftar(
  klien: pg.PoolClient,
  pendaftar: PendaftarRow,
): Promise<AnggotaRow> {
  const upd = await klien.query<AnggotaRow>(
    `
    insert into anggota (
      nomor, nama_lengkap, tanggal_lahir, alamat, plat, tipe_warna_unit,
      status, aktif_di_grup, kekurangan
    )
    values ($1, $2, $3::date, $4, $5, $6, 'LENGKAP', true, '{}')
    on conflict (nomor) do update set
      nama_lengkap = excluded.nama_lengkap,
      tanggal_lahir = excluded.tanggal_lahir,
      alamat = excluded.alamat,
      plat = excluded.plat,
      tipe_warna_unit = excluded.tipe_warna_unit,
      status = 'LENGKAP',
      aktif_di_grup = true,
      kekurangan = '{}',
      diperbarui_pada = now()
    returning ${RETURNING_ANGGOTA}
    `,
    [
      pendaftar.nomor,
      pendaftar.nama_lengkap,
      pendaftar.tanggal_lahir,
      pendaftar.alamat,
      pendaftar.plat,
      pendaftar.tipe_warna_unit,
    ],
  )
  await klien.query(
    `update pendaftar set status = 'disetujui', diperbarui_pada = now() where nomor = $1`,
    [pendaftar.nomor],
  )
  await klien.query(
    `update antrean set status = 'selesai' where nomor = $1 and status <> 'selesai'`,
    [pendaftar.nomor],
  )
  return upd.rows[0]
}

export async function setujuiPendaftar(
  pool: PoolDb,
  nomor: string,
): Promise<{ ok: boolean; anggota?: AnggotaRow; alasan?: string }> {
  const klien = await pool.connect()
  try {
    await klien.query('begin')
    const cek = await klien.query<PendaftarRow>(
      `
      select nomor, nama_lengkap, to_char(tanggal_lahir, 'YYYY-MM-DD') as tanggal_lahir,
        alamat, plat, tipe_warna_unit, status,
        dibuat_pada::text as dibuat_pada, diperbarui_pada::text as diperbarui_pada
      from pendaftar
      where nomor = $1
      limit 1
      `,
      [nomor],
    )
    const row = cek.rows[0]
    if (!row) {
      await klien.query('rollback')
      return { ok: false, alasan: `Nomor ${nomor} tidak ditemukan di daftar pendaftar.` }
    }
    const anggota = await promosikanBarisPendaftar(klien, row)
    await klien.query('commit')
    return { ok: true, anggota }
  } catch (err) {
    await klien.query('rollback')
    throw err
  } finally {
    klien.release()
  }
}

export async function tolakPendaftar(pool: PoolDb, nomor: string): Promise<boolean> {
  const res = await pool.query(
    `update pendaftar set status = 'ditolak', diperbarui_pada = now() where nomor = $1 and status = 'menunggu'`,
    [nomor],
  )
  return (res.rowCount ?? 0) > 0
}

async function upsertPendaftarStatus(
  klien: pg.PoolClient,
  input: PendaftarInput,
  status: 'menunggu' | 'disetujui',
): Promise<{ nomor: string; nama_lengkap: string; status: string }> {
  const res = await klien.query<{ nomor: string; nama_lengkap: string; status: string }>(
    `
    insert into pendaftar (nomor, nama_lengkap, tanggal_lahir, alamat, plat, tipe_warna_unit, status)
    values ($1, $2, $3::date, $4, $5, $6, $7)
    on conflict (nomor) do update set
      nama_lengkap = excluded.nama_lengkap,
      tanggal_lahir = excluded.tanggal_lahir,
      alamat = excluded.alamat,
      plat = excluded.plat,
      tipe_warna_unit = excluded.tipe_warna_unit,
      status = excluded.status,
      diperbarui_pada = now()
    returning nomor, nama_lengkap, status
    `,
    [input.nomor, input.nama_lengkap, input.tanggal_lahir, input.alamat, input.plat, input.tipe_warna_unit, status],
  )
  return res.rows[0] ?? { nomor: input.nomor, nama_lengkap: input.nama_lengkap, status }
}

async function lengkapiAnggotaAktifWeb(
  klien: pg.PoolClient,
  input: PendaftarInput,
): Promise<PendaftarWebResult> {
  const updated = await klien.query<{ nomor: string; nama_lengkap: string | null; status: string }>(
    `
    update anggota set
      nama_lengkap = coalesce(nullif(trim(nama_lengkap), ''), $2),
      tanggal_lahir = coalesce(tanggal_lahir, $3::date),
      alamat = coalesce(nullif(trim(alamat), ''), $4),
      plat = coalesce(nullif(trim(plat), ''), $5),
      tipe_warna_unit = coalesce(nullif(trim(tipe_warna_unit), ''), $6),
      kekurangan = '{}',
      status = 'LENGKAP',
      diperbarui_pada = now()
    where nomor = $1 and aktif_di_grup = true and status = 'DATA_KURANG'
    returning nomor, nama_lengkap, status
    `,
    [input.nomor, input.nama_lengkap, input.tanggal_lahir, input.alamat, input.plat, input.tipe_warna_unit],
  )
  const row = updated.rows[0]
  if (!row) {
    return { sudahDisetujui: true, langsungAktif: false, nomor: input.nomor, nama_lengkap: input.nama_lengkap, status: 'LENGKAP' }
  }
  await klien.query(`update antrean set status = 'selesai' where nomor = $1 and status <> 'selesai'`, [input.nomor])
  await upsertPendaftarStatus(klien, input, 'disetujui')
  return {
    sudahDisetujui: false,
    langsungAktif: true,
    nomor: row.nomor,
    nama_lengkap: row.nama_lengkap ?? input.nama_lengkap,
    status: row.status,
  }
}

export async function simpanPendaftarDariWeb(
  pool: PoolDb,
  input: PendaftarInput,
): Promise<PendaftarWebResult> {
  const klien = await pool.connect()
  try {
    await klien.query('begin')
    const angRes = await klien.query<{ nama_lengkap: string | null; status: string; aktif_di_grup: boolean }>(
      `select nama_lengkap, status, aktif_di_grup from anggota where nomor = $1 limit 1`,
      [input.nomor],
    )
    const ang = angRes.rows[0]
    let hasil: PendaftarWebResult
    if (ang?.status === 'LENGKAP') {
      hasil = { sudahDisetujui: true, langsungAktif: false, nomor: input.nomor, nama_lengkap: ang.nama_lengkap ?? input.nama_lengkap, status: 'LENGKAP' }
    } else if (ang && ang.aktif_di_grup && ang.status === 'DATA_KURANG') {
      hasil = await lengkapiAnggotaAktifWeb(klien, input)
    } else {
      const pendRes = !ang
        ? await klien.query<{ status: string; nama_lengkap: string }>(
            `select status, nama_lengkap from pendaftar where nomor = $1 limit 1`,
            [input.nomor],
          )
        : { rows: [] }
      const disetujui = pendRes.rows[0]?.status === 'disetujui'
      if (disetujui) {
        hasil = { sudahDisetujui: true, langsungAktif: false, nomor: input.nomor, nama_lengkap: pendRes.rows[0].nama_lengkap, status: 'disetujui' }
      } else {
        const saved = await upsertPendaftarStatus(klien, input, 'menunggu')
        hasil = { sudahDisetujui: false, langsungAktif: false, nomor: saved.nomor, nama_lengkap: saved.nama_lengkap, status: saved.status }
      }
    }
    await klien.query('commit')
    return hasil
  } catch (err) {
    await klien.query('rollback')
    throw err
  } finally {
    klien.release()
  }
}
