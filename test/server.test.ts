import { expect, test } from 'bun:test'
import type { PoolDb } from '../src/db'
import { buatServer, type ServerDbRepo } from '../src/server'

const mockDb: ServerDbRepo = {
  cekKesehatanDb: async () => true,
  ringkasanAnggota: async () => ({
    total: 116,
    aktif_di_grup: 114,
    per_status: [
      { status: 'DATA_KURANG', jumlah: 10 },
      { status: 'LENGKAP', jumlah: 104 },
      { status: 'NON_AKTIF', jumlah: 2 },
    ],
    kurang_per_kolom: { nama_lengkap: 10, tanggal_lahir: 10, alamat: 10, plat: 10, tipe_warna_unit: 10 },
  }),
  simpanPendaftarDariWeb: async (_pool, input) => ({
    sudahDisetujui: false,
    langsungAktif: true,
    nomor: input.nomor,
    nama_lengkap: input.nama_lengkap,
    status: 'LENGKAP',
  }),
}

function buatApp() {
  return buatServer({
    pool: {} as PoolDb,
    formBaseUrl: 'https://point-karawang.netlify.app',
    formSecret: 'rahasia-super-aman',
    botNumbers: new Set(['+6289686089691']),
    getBotNumbers: () => new Set(['+6289686089691', '+6281999999999']),
    getWaStatus: () => 'connected',
    db: mockDb,
  })
}

test('GET /health dan GET /api/ringkasan berjalan dengan baik', async () => {
  const app = buatApp()
  const resHealth = await app.handle(new Request('http://localhost/health'))
  expect(resHealth.status).toBe(200)
  expect(await resHealth.json()).toEqual({ ok: true, db: true, wa: 'connected' })

  const resRingkas = await app.handle(new Request('http://localhost/api/ringkasan'))
  expect(resRingkas.status).toBe(200)
  const json = (await resRingkas.json()) as { total: number; aktif_di_grup: number }
  expect(json.total).toBe(116)
  expect(json.aktif_di_grup).toBe(114)
})

test('GET /formulir meneruskan ke URL formulir Netlify sambil menjaga token', async () => {
  const app = buatApp()
  const res = await app.handle(new Request('http://localhost/formulir?t=abc123'))
  expect(res.status).toBe(302)
  expect(res.headers.get('location')).toBe('https://point-karawang.netlify.app/formulir?t=abc123')
})

test('POST /api/formulir menolak akses tanpa secret dan nomor bot', async () => {
  const app = buatApp()
  const unauth = await app.handle(
    new Request('http://localhost/api/formulir', { method: 'POST', body: '{}' }),
  )
  expect(unauth.status).toBe(401)

  const botSubmit = await app.handle(
    new Request('http://localhost/api/formulir', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer rahasia-super-aman' },
      body: JSON.stringify({
        nomor: '089686089691', nama_lengkap: 'Bot Point', tanggal_lahir: '1990-01-01',
        alamat: 'Perum Mawar Karawang', plat: 'T 1234 AA', tipe_warna_unit: 'Brio Putih',
      }),
    }),
  )
  expect(botSubmit.status).toBe(422)

  const dynamicBotSubmit = await app.handle(
    new Request('http://localhost/api/formulir', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer rahasia-super-aman' },
      body: JSON.stringify({
        nomor: '081999999999', nama_lengkap: 'Bot Dinamis', tanggal_lahir: '1990-01-01',
        alamat: 'Perum Mawar Karawang', plat: 'T 1234 AA', tipe_warna_unit: 'Brio Putih',
      }),
    }),
  )
  expect(dynamicBotSubmit.status).toBe(422)
})

test('POST /api/formulir menyimpan pendaftaran yang valid', async () => {
  const app = buatApp()
  const validSubmit = await app.handle(
    new Request('http://localhost/api/formulir', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer rahasia-super-aman' },
      body: JSON.stringify({
        nomor: '081234567890', nama_lengkap: 'Budi Santoso', tanggal_lahir: '1990-05-12',
        alamat: 'Perum Mawar Blok A1 Karawang', plat: 'T 1234 AA', tipe_warna_unit: 'Honda Brio Putih',
      }),
    }),
  )
  expect(validSubmit.status).toBe(200)
  expect(await validSubmit.json()).toEqual({
    ok: true,
    nomor: '+6281234567890',
    nama_lengkap: 'Budi Santoso',
    status: 'LENGKAP',
    sudahDisetujui: false,
    langsungAktif: true,
  })
})
