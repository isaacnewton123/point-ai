import { timingSafeEqual } from 'node:crypto'
import { Elysia } from 'elysia'
import {
  cekKesehatanDb,
  ringkasanAnggota,
  simpanPendaftarDariWeb,
  type PendaftarInput,
  type PendaftarWebResult,
  type PoolDb,
  type RingkasanDb,
} from './db'
import {
  KOLOM_WAJIB,
  LABEL_KOLOM,
  normalisasiNomor,
  validasiKolom,
  type KolomWajib,
} from './validasi'

export type ServerDbRepo = {
  cekKesehatanDb: (pool: PoolDb) => Promise<boolean>
  ringkasanAnggota: (pool: PoolDb) => Promise<RingkasanDb>
  simpanPendaftarDariWeb?: (pool: PoolDb, input: PendaftarInput) => Promise<PendaftarWebResult>
}

export type ServerDeps = {
  pool: PoolDb
  formBaseUrl: string
  formSecret?: string
  botNumbers?: Set<string>
  getBotNumbers?: () => Set<string>
  getWaStatus?: () => string
  db?: ServerDbRepo
}

const DEFAULT_DB: ServerDbRepo = {
  cekKesehatanDb,
  ringkasanAnggota,
  simpanPendaftarDariWeb,
}

function redirectKeFormulir(baseUrl: string, requestUrl: string): Response {
  const asal = new URL(requestUrl)
  const tujuan = new URL('/formulir', baseUrl)
  asal.searchParams.forEach((nilai, kunci) => {
    tujuan.searchParams.set(kunci, nilai)
  })
  return Response.redirect(tujuan.toString(), 302)
}

function cocokkanSecret(request: Request, secret: string | undefined): boolean {
  if (!secret) return true
  const auth = request.headers.get('authorization')?.trim() ?? ''
  const bearer = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7).trim() : ''
  const headerAlt = request.headers.get('x-form-secret')?.trim() ?? ''
  const kandidat = bearer || headerAlt
  if (!kandidat) return false
  const a = Buffer.from(kandidat, 'utf8')
  const b = Buffer.from(secret, 'utf8')
  return a.length === b.length && timingSafeEqual(a, b)
}

function validasiPayloadFormulir(
  body: Record<string, unknown>,
  botNumbers?: Set<string>,
): { input?: PendaftarInput; errors?: Record<string, string> } {
  const errors: Record<string, string> = {}
  const rawNomor = typeof body.nomor === 'string' ? body.nomor : ''
  const nomor = normalisasiNomor(rawNomor)
  if (!nomor) {
    errors.nomor = rawNomor.trim()
      ? 'Format nomor WhatsApp tidak valid (contoh: 081234567890).'
      : 'Nomor WhatsApp wajib diisi.'
  } else if (botNumbers?.has(nomor)) {
    errors.nomor = 'Nomor bot resmi tidak dapat didaftarkan sebagai anggota.'
  }

  const isian: Partial<Record<KolomWajib, string>> = {}
  for (const kolom of KOLOM_WAJIB) {
    const raw = typeof body[kolom] === 'string' ? body[kolom].trim() : ''
    if (!raw) {
      errors[kolom] = `${LABEL_KOLOM[kolom]} wajib diisi.`
      continue
    }
    const bersih = validasiKolom(kolom, raw)
    if (bersih) isian[kolom] = bersih
    else errors[kolom] = `${LABEL_KOLOM[kolom]} belum valid.`
  }

  if (!nomor || Object.keys(errors).length > 0) {
    return { errors }
  }
  return { input: { nomor, ...(isian as Record<KolomWajib, string>) } }
}

async function tanganiPostFormulir(
  request: Request,
  deps: ServerDeps,
  simpanFn: (pool: PoolDb, input: PendaftarInput) => Promise<PendaftarWebResult>,
): Promise<Response> {
  if (!cocokkanSecret(request, deps.formSecret)) {
    return Response.json({ ok: false, error: 'Akses ditolak.' }, { status: 401 })
  }
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
  const botAktif = deps.getBotNumbers ? deps.getBotNumbers() : deps.botNumbers
  const { input, errors } = validasiPayloadFormulir(body, botAktif)
  if (!input) {
    return Response.json(
      { ok: false, error: 'Periksa kembali semua isian yang wajib dilengkapi.', errors },
      { status: 422 },
    )
  }
  const hasil = await simpanFn(deps.pool, input)
  return Response.json({
    ok: true,
    nomor: hasil.nomor,
    nama_lengkap: hasil.nama_lengkap,
    status: hasil.status,
    sudahDisetujui: hasil.sudahDisetujui,
    langsungAktif: hasil.langsungAktif,
  })
}

export function buatServer(deps: ServerDeps) {
  const db = deps.db ?? DEFAULT_DB
  const simpanFn = db.simpanPendaftarDariWeb ?? simpanPendaftarDariWeb
  return new Elysia()
    .get('/', ({ request }) => redirectKeFormulir(deps.formBaseUrl, request.url))
    .get('/formulir', ({ request }) => redirectKeFormulir(deps.formBaseUrl, request.url))
    .get('/health', async () => {
      const dbOk = await db.cekKesehatanDb(deps.pool)
      return { ok: dbOk, db: dbOk, wa: deps.getWaStatus ? deps.getWaStatus() : 'disabled' }
    })
    .get('/api/ringkasan', () => db.ringkasanAnggota(deps.pool))
    .post('/api/formulir', ({ request }) => tanganiPostFormulir(request, deps, simpanFn))
}
