import { expect, test } from 'bun:test'
import { bersihkanJawaban, buatSambutanMasuk, jawabPesan } from '../src/ai/agent'
import { jalankanTool, type DbRepo, type ToolContext } from '../src/ai/tools'
import type { AnggotaRow, PendaftarRow, PoolDb } from '../src/db'

function buatSampleRow(): AnggotaRow {
  return {
    nomor: '+628111111111', wa_id: null, nama_kontak: 'Tester', nama_lengkap: 'Tester Satu',
    tanggal_lahir: '1990-01-01', alamat: 'Perum Mawar No 1 Karawang',
    plat: 'T1234AA', tipe_warna_unit: 'Brio Putih', status: 'LENGKAP',
    aktif_di_grup: true, kekurangan: [], diperbarui_pada: new Date().toISOString(),
  }
}

function buatSamplePendaftar(): PendaftarRow {
  return {
    nomor: '+6281299998888', nama_lengkap: 'Calon Anggota', tanggal_lahir: '1992-04-10',
    alamat: 'Perum Karawang Baru', plat: 'T8888BB', tipe_warna_unit: 'Avanza Hitam',
    status: 'menunggu', dibuat_pada: new Date().toISOString(), diperbarui_pada: new Date().toISOString(),
  }
}

function buatMockRepo(): {
  repo: DbRepo
  lastSaved: () => { nomor: string | null; timpa: boolean | undefined }
} {
  let savedNomor: string | null = null
  let savedTimpa: boolean | undefined
  const sampleRow = buatSampleRow()
  const samplePendaftar = buatSamplePendaftar()
  return {
    lastSaved: () => ({ nomor: savedNomor, timpa: savedTimpa }),
    repo: {
      ringkasanAnggota: async () => ({
        total: 116, aktif_di_grup: 114,
        per_status: [{ status: 'DATA_KURANG', jumlah: 10 }, { status: 'LENGKAP', jumlah: 104 }, { status: 'NON_AKTIF', jumlah: 2 }],
        kurang_per_kolom: { nama_lengkap: 10, tanggal_lahir: 10, alamat: 10, plat: 10, tipe_warna_unit: 10 },
      }),
      daftarBelumLengkap: async () => [],
      cariAnggota: async () => [sampleRow],
      detailAnggota: async () => sampleRow,
      detailAnggotaByWaId: async (_pool, waId) => (waId === '5205684944979@lid' ? { ...sampleRow, wa_id: waId, nama_lengkap: 'Hadi Ketum' } : null),
      cariNomorDariWaId: async (_pool, waId) => (waId === '5205684944979@lid' ? sampleRow.nomor : null),
      riwayatPeristiwa: async () => [],
      simpanDataAnggota: async (_pool, nomor, _isian, opsi) => {
        savedNomor = nomor
        savedTimpa = opsi?.timpa
        return { ...sampleRow, nomor }
      },
      daftarPendaftar: async () => [samplePendaftar],
      setujuiPendaftar: async (_pool, nomor) => ({ ok: true, anggota: { ...sampleRow, nomor } }),
      tolakPendaftar: async () => true,
      ambilStrukturOrganisasi: async () => [
        { urutan: 1, jabatan: 'Ketua Umum', nomor: '+6287733606035', nama_panggilan: 'Pak Hadi', nama_lengkap: 'Muhammad Syamsul Hadi', wa_id: '5205684944979@lid', tugas: 'Memimpin organisasi' },
      ],
    },
  }
}

function buatCtx(isAdmin: boolean, repo: DbRepo): ToolContext {
  return {
    pool: {} as PoolDb, chatKey: '120363000@g.us', senderNomor: '+628111111111', senderNama: isAdmin ? 'Admin' : 'Budi',
    isAdmin, isGroup: true, formBaseUrl: 'https://point-karawang.netlify.app', formSecret: 'secret',
    botNumbers: new Set(['+6289686089691']),
    getBotNumbers: () => new Set(['+6289686089691', '+6281999999999']),
    ingatkanDiGrup: async ({ limit }) => ({ ok: true, pesan: `Pengingat ${limit ?? 3}` }), db: repo,
  }
}

function buatMockFetch() {
  let callCount = 0
  const fn = (async () => {
    callCount += 1
    if (callCount === 1) {
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: null, tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'ringkasan_anggota', arguments: '{}' } }] } }],
        }),
        { status: 200 },
      )
    }
    return new Response(
      JSON.stringify({ choices: [{ message: { content: '<think>cek</think>Dari catatan sekarang, ada 114 anggota aktif: 104 sudah lengkap dan 10 masih kurang.' } }] }),
      { status: 200 },
    )
  }) as unknown as typeof fetch
  return { fn, getCount: () => callCount }
}

test('bersihkanJawaban membuang blok <think> dan merapikan format WhatsApp', () => {
  const mentah = '<think>berpikir panjang</think>\n\nHalo kak, datanya sudah lengkap ya.\n\n\nSilakan dicek.'
  expect(bersihkanJawaban(mentah)).toBe('Halo kak, datanya sudah lengkap ya.\n\nSilakan dicek.')
})

test('bersihkanJawaban mengubah Markdown ke format resmi WhatsApp tanpa merusak format WA asli', () => {
  const markdown = [
    '### Daftar Member',
    '---',
    '**Total: 10 orang** dengan _catatan khusus_ dan ~lama~ *_kombinasi_*',
    '* Cek [Formulir](https://point-karawang.netlify.app/formulir)',
    '1. Simpan plat `T 1590 BE` atau ```KODE123```',
    '> Kutipan resmi',
  ].join('\n')
  const hasil = bersihkanJawaban(markdown)
  expect(hasil).toContain('*Daftar Member*')
  expect(hasil).toContain('*Total: 10 orang*')
  expect(hasil).toContain('_catatan khusus_')
  expect(hasil).toContain('~lama~')
  expect(hasil).toContain('*_kombinasi_*')
  expect(hasil).toContain('- Cek Formulir: https://point-karawang.netlify.app/formulir')
  expect(hasil).toContain('1. Simpan plat `T 1590 BE` atau ```KODE123```')
  expect(hasil).toContain('> Kutipan resmi')
  expect(hasil).not.toContain('###')
  expect(hasil).not.toContain('---')
  expect(hasil).not.toContain('**')
})

test('non-admin ditolak untuk ingatkan_di_grup, setujui/tolak pendaftar, timpa, dan ubah data orang lain', async () => {
  const { repo, lastSaved } = buatMockRepo()
  const ctx = buatCtx(false, repo)
  expect((JSON.parse(await jalankanTool('ingatkan_di_grup', { limit: 3 }, ctx)) as { ok: boolean }).ok).toBe(false)
  expect((JSON.parse(await jalankanTool('setujui_pendaftar', { nomor: '081299998888' }, ctx)) as { ok: boolean }).ok).toBe(false)
  expect((JSON.parse(await jalankanTool('tolak_pendaftar', { nomor: '081299998888' }, ctx)) as { ok: boolean }).ok).toBe(false)
  await jalankanTool('simpan_data_diri', { nomor_target: '+628999999999', plat: 'T 9999 ZZ', timpa: true }, ctx)
  expect(lastSaved()).toEqual({ nomor: '+628111111111', timpa: false })
})

test('admin dapat mengoreksi data anggota (timpa=true), membatasi reminder max 5, dan menolak nomor bot', async () => {
  const { repo, lastSaved } = buatMockRepo()
  const ctx = buatCtx(true, repo)
  const ingat = JSON.parse(await jalankanTool('ingatkan_di_grup', { limit: 20 }, ctx)) as { ok: boolean; pesan: string }
  expect(ingat).toEqual({ ok: true, pesan: 'Pengingat 5' })

  const koreksi = JSON.parse(
    await jalankanTool('simpan_data_diri', { nomor_target: '+628986268356', plat: 'T 1234 AB', timpa: true }, ctx),
  ) as { ok: boolean; ditimpa: boolean }
  expect(koreksi.ok).toBe(true)
  expect(koreksi.ditimpa).toBe(true)
  expect(lastSaved()).toEqual({ nomor: '+628986268356', timpa: true })

  const tolakBot = JSON.parse(
    await jalankanTool('simpan_data_diri', { nomor_target: '+6289686089691', plat: 'T 1234 AB', timpa: true }, ctx),
  ) as { ok: boolean }
  expect(tolakBot.ok).toBe(false)

  const tolakLoginDinamis = JSON.parse(
    await jalankanTool('simpan_data_diri', { nomor_target: '+6281999999999', plat: 'T 1234 AB', timpa: true }, ctx),
  ) as { ok: boolean }
  expect(tolakLoginDinamis.ok).toBe(false)
})

test('jawabPesan menjalankan loop tool-calling dan membalas berdasarkan hasil tool', async () => {
  const { repo } = buatMockRepo()
  const { fn, getCount } = buatMockFetch()
  const fakePool = { query: async () => ({ rows: [] }) } as unknown as PoolDb
  const jawaban = await jawabPesan(
    { chatKey: '120363000@g.us', teks: 'berapa yang kurang?', senderNomor: '+628111111111', senderNama: 'Isaac', isAdmin: true, isGroup: true },
    { pool: fakePool, apiKey: 'dummy', model: 'm1', fallbackModel: 'm2', formBaseUrl: 'https://point-karawang.netlify.app', formSecret: 'secret', fetchFn: fn, db: repo },
  )
  expect(getCount()).toBe(2)
  expect(jawaban).toContain('104 sudah lengkap dan 10 masih kurang')
  expect(jawaban).not.toContain('<think>')
})

test('buatSambutanMasuk menyertakan tag mention dan link formulir saat data belum lengkap', async () => {
  const linkFormulir = 'https://point-karawang.netlify.app/formulir'
  const mockTanpaTag = (async () =>
    new Response(JSON.stringify({ choices: [{ message: { content: 'Selamat datang ya!' } }] }), { status: 200 })) as unknown as typeof fetch
  const teks = await buatSambutanMasuk(
    {
      nomor: '+6281234567890', namaKontak: 'Budi', mentionTag: '@6281234567890',
      linkFormulir, kekurangan: ['nama_lengkap', 'plat'], dariPendaftar: false,
    },
    { apiKey: 'dummy', model: 'm1', fallbackModel: 'm2', fetchFn: mockTanpaTag },
  )
  expect(teks).toContain('@6281234567890')
  expect(teks).toContain(linkFormulir)
})

test('buatSambutanMasuk mengabarkan aktif otomatis tanpa memaksa link jika dariPendaftar true', async () => {
  const linkFormulir = 'https://point-karawang.netlify.app/formulir'
  const mockSambutan = (async () =>
    new Response(
      JSON.stringify({ choices: [{ message: { content: 'Halo @6281234567890, selamat datang! Datamu sudah aktif otomatis.' } }] }),
      { status: 200 },
    )) as unknown as typeof fetch
  const teks = await buatSambutanMasuk(
    {
      nomor: '+6281234567890', namaKontak: 'Budi', mentionTag: '@6281234567890',
      linkFormulir, kekurangan: [], dariPendaftar: true,
    },
    { apiKey: 'dummy', model: 'm1', fallbackModel: 'm2', fetchFn: mockSambutan },
  )
  expect(teks).toContain('@6281234567890')
  expect(teks).not.toContain(linkFormulir)
})

test('detail_anggota mengenali tag @mention / @lid lewat kolom wa_id', async () => {
  const { repo } = buatMockRepo()
  const ctx = buatCtx(true, repo)
  const hasil = JSON.parse(await jalankanTool('detail_anggota', { nomor_atau_nama: '@5205684944979' }, ctx)) as {
    ditemukan: boolean
    anggota?: { nama_lengkap?: string; nomor?: string }
  }
  expect(hasil.ditemukan).toBe(true)
  expect(hasil.anggota?.nama_lengkap).toBe('Hadi Ketum')
  expect(hasil.anggota?.nomor).toBe('+628111111111')
})

test('struktur_organisasi mengembalikan daftar pengurus POINT', async () => {
  const { repo } = buatMockRepo()
  const ctx = buatCtx(false, repo)
  const hasil = JSON.parse(await jalankanTool('struktur_organisasi', {}, ctx)) as {
    jumlah: number
    pengurus: { jabatan: string; nama_lengkap: string }[]
  }
  expect(hasil.jumlah).toBe(1)
  expect(hasil.pengurus[0]?.jabatan).toBe('Ketua Umum')
})
