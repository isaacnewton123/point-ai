import type pg from 'pg'
import { hitungKekurangan, KOLOM_WAJIB } from '../validasi'
import type { PendaftarRow } from './pendaftar'
import { SELECT_ANGGOTA, type AnggotaRow, type PoolDb } from './pool'

export type PesertaSinkron = {
  nomor: string
  waId: string | null
  namaKontak: string | null
}

export type HasilSinkronGrup = {
  ok: boolean
  alasan?: string
  totalGrup: number
  diaktifkan: number
  dipromosikan: number
  ditambahkan: number
  dinonaktifkan: number
}

async function segarkanIdentitasPeserta(
  klien: pg.PoolClient,
  existing: AnggotaRow,
  namaKontak: string | null,
  waId: string | null,
): Promise<void> {
  if (waId && existing.wa_id !== waId) {
    await klien.query(`update anggota set wa_id = null where wa_id = $1 and nomor <> $2`, [waId, existing.nomor])
    await klien.query(`update anggota set wa_id = $2, diperbarui_pada = now() where nomor = $1`, [existing.nomor, waId])
  }
  if (namaKontak && !existing.nama_kontak) {
    await klien.query(`update anggota set nama_kontak = $2 where nomor = $1 and nama_kontak is null`, [existing.nomor, namaKontak])
  }
}

async function sisipDariPendaftarDiam(
  klien: pg.PoolClient,
  pend: PendaftarRow,
  namaKontak: string | null,
  waId: string | null,
): Promise<void> {
  if (waId) await klien.query(`update anggota set wa_id = null where wa_id = $1 and nomor <> $2`, [waId, pend.nomor])
  await klien.query(
    `insert into anggota (nomor, wa_id, nama_kontak, nama_lengkap, tanggal_lahir, alamat, plat, tipe_warna_unit, status, aktif_di_grup, kekurangan)
     values ($1, $2, $3, $4, $5::date, $6, $7, $8, 'LENGKAP', true, '{}')
     on conflict (nomor) do update set
       wa_id = coalesce(excluded.wa_id, anggota.wa_id),
       nama_kontak = coalesce(anggota.nama_kontak, excluded.nama_kontak),
       nama_lengkap = excluded.nama_lengkap,
       tanggal_lahir = excluded.tanggal_lahir,
       alamat = excluded.alamat,
       plat = excluded.plat,
       tipe_warna_unit = excluded.tipe_warna_unit,
       status = 'LENGKAP',
       aktif_di_grup = true,
       kekurangan = '{}',
       diperbarui_pada = now()`,
    [pend.nomor, waId, namaKontak, pend.nama_lengkap, pend.tanggal_lahir, pend.alamat, pend.plat, pend.tipe_warna_unit],
  )
  await klien.query(`update pendaftar set status = 'disetujui', diperbarui_pada = now() where nomor = $1`, [pend.nomor])
  await klien.query(`update antrean set status = 'selesai' where nomor = $1 and status <> 'selesai'`, [pend.nomor])
}

async function sinkronSatuPeserta(
  klien: pg.PoolClient,
  peserta: PesertaSinkron,
  existing: AnggotaRow | undefined,
): Promise<'diaktifkan' | 'dipromosikan' | 'ditambahkan' | 'tetap'> {
  const waId = peserta.waId?.endsWith('@lid') ? peserta.waId : null
  if (existing) {
    await segarkanIdentitasPeserta(klien, existing, peserta.namaKontak, waId)
    if (existing.aktif_di_grup) return 'tetap'
    const kek = hitungKekurangan(existing)
    const statusBaru = kek.length === 0 ? 'LENGKAP' : 'DATA_KURANG'
    await klien.query(
      `update anggota set aktif_di_grup = true, status = $2, kekurangan = $3, diperbarui_pada = now() where nomor = $1`,
      [existing.nomor, statusBaru, kek],
    )
    return 'diaktifkan'
  }

  const pendRes = await klien.query<PendaftarRow>(
    `select nomor, nama_lengkap, to_char(tanggal_lahir, 'YYYY-MM-DD') as tanggal_lahir,
      alamat, plat, tipe_warna_unit, status,
      dibuat_pada::text as dibuat_pada, diperbarui_pada::text as diperbarui_pada
     from pendaftar where nomor = $1 and status = 'menunggu' limit 1`,
    [peserta.nomor],
  )
  const pend = pendRes.rows[0]
  if (pend) {
    await sisipDariPendaftarDiam(klien, pend, peserta.namaKontak, waId)
    return 'dipromosikan'
  }

  await klien.query(
    `insert into anggota (nomor, wa_id, nama_kontak, status, aktif_di_grup, kekurangan)
     values ($1, $2, $3, 'DATA_KURANG', true, $4)
     on conflict (nomor) do nothing`,
    [peserta.nomor, waId, peserta.namaKontak, [...KOLOM_WAJIB]],
  )
  return 'ditambahkan'
}

async function terapkanSinkronTransaksi(
  pool: PoolDb,
  pesertaBersih: PesertaSinkron[],
  kecuali: Set<string>,
): Promise<HasilSinkronGrup> {
  const klien = await pool.connect()
  try {
    await klien.query('begin')
    if (kecuali.size > 0) {
      await klien.query(`delete from anggota where nomor = any($1::text[])`, [[...kecuali]])
    }
    const semuaDb = await klien.query<AnggotaRow>(SELECT_ANGGOTA)
    const petaDb = new Map(semuaDb.rows.map((r) => [r.nomor, r]))

    let diaktifkan = 0
    let dipromosikan = 0
    let ditambahkan = 0
    for (const p of pesertaBersih) {
      const hasil = await sinkronSatuPeserta(klien, p, petaDb.get(p.nomor))
      if (hasil === 'diaktifkan') diaktifkan += 1
      else if (hasil === 'dipromosikan') dipromosikan += 1
      else if (hasil === 'ditambahkan') ditambahkan += 1
    }

    const nomorGrup = pesertaBersih.map((p) => p.nomor)
    const nonAktifRes = await klien.query(
      `update anggota set aktif_di_grup = false, status = 'NON_AKTIF', diperbarui_pada = now()
       where aktif_di_grup = true and not (nomor = any($1::text[]))`,
      [nomorGrup],
    )
    await klien.query('commit')
    return {
      ok: true,
      totalGrup: pesertaBersih.length,
      diaktifkan,
      dipromosikan,
      ditambahkan,
      dinonaktifkan: nonAktifRes.rowCount ?? 0,
    }
  } catch (err) {
    await klien.query('rollback')
    throw err
  } finally {
    klien.release()
  }
}

export async function sinkronkanPesertaGrup(
  pool: PoolDb,
  pesertaMentah: PesertaSinkron[],
  opsi?: { kecualiNomor?: Set<string>; minPesertaAman?: number },
): Promise<HasilSinkronGrup> {
  const kecuali = opsi?.kecualiNomor ?? new Set<string>()
  const petaPeserta = new Map<string, PesertaSinkron>()
  for (const p of pesertaMentah) {
    if (!p.nomor || kecuali.has(p.nomor)) continue
    if (!petaPeserta.has(p.nomor)) petaPeserta.set(p.nomor, p)
  }

  const pesertaBersih = [...petaPeserta.values()]
  const aktifRes = await pool.query<{ total: number }>(
    `select count(*)::int as total from anggota where aktif_di_grup = true`,
  )
  const aktifSekarang = aktifRes.rows[0]?.total ?? 0
  const ambangMinimum = Math.max(opsi?.minPesertaAman ?? 20, Math.floor(aktifSekarang * 0.5))

  if (pesertaBersih.length === 0 || (aktifSekarang >= 20 && pesertaBersih.length < ambangMinimum)) {
    return {
      ok: false,
      alasan: `Jumlah peserta terbaca (${pesertaBersih.length}) di bawah ambang aman (${ambangMinimum})`,
      totalGrup: pesertaBersih.length,
      diaktifkan: 0,
      dipromosikan: 0,
      ditambahkan: 0,
      dinonaktifkan: 0,
    }
  }

  return terapkanSinkronTransaksi(pool, pesertaBersih, kecuali)
}
