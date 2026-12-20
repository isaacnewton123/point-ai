import { Boom } from '@hapi/boom'
import makeWASocket, {
  Browsers,
  DisconnectReason,
  fetchLatestBaileysVersion,
  useMultiFileAuthState,
  type ConnectionState,
  type GroupMetadata,
  type WASocket,
} from '@whiskeysockets/baileys'
import { resolve } from 'node:path'
import pino from 'pino'
import qrcode from 'qrcode-terminal'
import type { AiDeps } from '../ai/agent'
import type { AppConfig } from '../config'
import { sinkronkanPesertaGrup, type PesertaSinkron, type PoolDb } from '../db'
import { tanganiPerubahanPeserta, tanganiPesanUpsert, type HandlerDeps } from './handlers'
import { acakManusiawiMs, AntreanChat, PenjagaRateLimit, tidur } from './human'
import { bersihkanJidUser, jidKeNomorLangsung, selesaikanNomorPeserta, type WaState } from './jid'
import { kirimPengingatGrup } from './pengingat'

export type WaController = {
  status: () => string
  botNumbers: () => Set<string>
  tutup: () => void
}

const MAKS_RECONNECT_BERTURUT = 6

function kumpulkanNomorBot(aktif: WASocket | null, config: AppConfig): Set<string> {
  const hasil = new Set<string>(config.botNumbers)
  const selfNomor = jidKeNomorLangsung(aktif?.user?.id)
  if (selfNomor) hasil.add(selfNomor)
  return hasil
}

function buatAiDeps(
  aktif: WASocket,
  opsi: {
    config: AppConfig
    pool: PoolDb
    state: WaState
    aiDepsBase: AiDeps
    antreanChat: AntreanChat
    rateLimit: PenjagaRateLimit
  },
): AiDeps {
  const ambilBot = () => kumpulkanNomorBot(aktif, opsi.config)
  return {
    ...opsi.aiDepsBase,
    botNumbers: ambilBot(),
    getBotNumbers: ambilBot,
    ingatkanDiGrup: (target) =>
      kirimPengingatGrup({
        sock: aktif,
        state: opsi.state,
        pool: opsi.pool,
        antreanChat: opsi.antreanChat,
        rateLimit: opsi.rateLimit,
        aiDeps: opsi.aiDepsBase,
        formBaseUrl: opsi.config.formBaseUrl,
        grupJid: target.grupJid ?? opsi.config.grupJid,
        limit: target.limit,
        filter: target.filter,
        getKecualiNomor: ambilBot,
      }),
  }
}

async function pilihGrupTarget(aktif: WASocket, config: AppConfig): Promise<GroupMetadata | null> {
  if (config.grupJid) {
    return aktif.groupMetadata(config.grupJid).catch(() => null)
  }
  const semuaGrup = await aktif.groupFetchAllParticipating().catch(() => null)
  if (!semuaGrup) return null
  const daftar = Object.values(semuaGrup)
  const cocokNama = daftar.find((g) => g.subject.toLowerCase().includes('point'))
  if (cocokNama) return cocokNama
  const terbesar = [...daftar].sort((a, b) => b.participants.length - a.participants.length)[0]
  return terbesar && terbesar.participants.length >= 25 ? terbesar : null
}

async function sinkronGrupDiamDiam(
  aktif: WASocket,
  state: WaState,
  config: AppConfig,
  pool: PoolDb,
): Promise<void> {
  await tidur(acakManusiawiMs(4_500, 9_500))
  const meta = await pilihGrupTarget(aktif, config)
  if (!meta) {
    console.warn('[WA Sync] Grup target tidak ditemukan, sinkronisasi otomatis dilewati.')
    return
  }
  state.grupCache.set(meta.id, meta)
  const kecualiNomor = kumpulkanNomorBot(aktif, config)
  const peserta: PesertaSinkron[] = []

  for (const p of meta.participants) {
    const item = p as typeof p & { phoneNumber?: string; notify?: string; name?: string }
    const rawId = bersihkanJidUser(item.id) ?? item.id
    const nomor = await selesaikanNomorPeserta(aktif, state, rawId, item.phoneNumber ?? null, null, pool)
    if (!nomor || kecualiNomor.has(nomor)) continue
    const waId = rawId.endsWith('@lid') ? rawId : bersihkanJidUser(item.lid)
    const namaKontak = item.notify?.trim() || item.name?.trim() || null
    peserta.push({ nomor, waId: waId ?? null, namaKontak })
  }

  const minTerbaca = Math.max(20, Math.floor((meta.participants.length - kecualiNomor.size) * 0.6))
  if (peserta.length < minTerbaca) {
    console.warn(`[WA Sync] Terbaca ${peserta.length}/${meta.participants.length} nomor di "${meta.subject}" (<${minTerbaca}), sinkronisasi dibatalkan.`)
    return
  }

  const hasil = await sinkronkanPesertaGrup(pool, peserta, { kecualiNomor, minPesertaAman: minTerbaca })
  console.log(
    `[WA Sync] "${meta.subject}": ok=${hasil.ok}, aktif=${hasil.totalGrup}, +baru=${hasil.ditambahkan}, +kembali=${hasil.diaktifkan}, +pendaftar=${hasil.dipromosikan}, nonaktif=${hasil.dinonaktifkan}`,
  )
}

function hitungJedaReconnectMs(percobaan: number): number {
  const eksponen = Math.min(percobaan, 5)
  const dasar = 10_000 * 2 ** (eksponen - 1)
  return Math.min(dasar + acakManusiawiMs(1_500, 8_500), 300_000)
}

function apakahHarusBerhenti(code: number | undefined): boolean {
  return (
    code === DisconnectReason.loggedOut ||
    code === DisconnectReason.forbidden ||
    code === DisconnectReason.connectionReplaced ||
    code === DisconnectReason.badSession
  )
}

type KontrolKoneksi = {
  setStatus: (s: string) => void
  isDitutup: () => boolean
  resetBackoff: () => void
  nextPercobaan: () => number
  onTerbuka: () => void
  jadwalkanSambung: (jedaMs: number) => void
}

function tanganiKoneksi(
  update: Partial<ConnectionState>,
  aktif: WASocket,
  kontrol: KontrolKoneksi,
): void {
  if (update.qr) {
    kontrol.setStatus('waiting_qr')
    console.log('\n[WA] Scan QR Code berikut lewat WhatsApp -> Perangkat Tertaut:')
    qrcode.generate(update.qr, { small: true })
  }
  if (update.connection === 'open') {
    kontrol.resetBackoff()
    kontrol.setStatus('connected')
    console.log(`[WA] Terhubung sebagai ${aktif.user?.id ?? 'unknown'}`)
    kontrol.onTerbuka()
    return
  }
  if (update.connection === 'close') {
    const code = (update.lastDisconnect?.error as Boom | undefined)?.output?.statusCode
    if (apakahHarusBerhenti(code)) {
      kontrol.setStatus(code === DisconnectReason.forbidden ? 'forbidden_403' : 'logged_out')
      console.error(`[WA] Sesi dihentikan oleh WhatsApp (kode=${code}). Scan QR ulang atau cek nomor sebelum menyambung lagi.`)
      return
    }
    const ke = kontrol.nextPercobaan()
    if (ke > MAKS_RECONNECT_BERTURUT) {
      kontrol.setStatus('paused_backoff')
      console.error(`[WA] Gagal sambung ulang ${MAKS_RECONNECT_BERTURUT}x berturut-turut (kode=${code ?? 'unknown'}). Berhenti agar tidak spam server WA.`)
      return
    }
    const jeda = hitungJedaReconnectMs(ke)
    kontrol.setStatus('disconnected')
    console.log(`[WA] Koneksi terputus (kode=${code ?? 'unknown'}). Coba sambung #${ke} dalam ${Math.round(jeda / 1000)} detik...`)
    if (!kontrol.isDitutup()) kontrol.jadwalkanSambung(jeda)
  }
}

function pasangEventWa(
  aktif: WASocket,
  handlerDeps: HandlerDeps,
  saveCreds: () => Promise<void>,
  kontrol: KontrolKoneksi,
): void {
  aktif.ev.on('creds.update', saveCreds)
  aktif.ev.on('connection.update', (u) => tanganiKoneksi(u, aktif, kontrol))
  aktif.ev.on('group-participants.update', (ev) => {
    void tanganiPerubahanPeserta(handlerDeps, ev).catch((err) =>
      console.error('[WA] Error peserta grup:', err instanceof Error ? err.message : err),
    )
  })
  aktif.ev.on('messages.upsert', (u) => {
    void tanganiPesanUpsert(handlerDeps, u).catch((err) =>
      console.error('[WA] Error pesan masuk:', err instanceof Error ? err.message : err),
    )
  })
}

async function buatSocketBaru(authDir: string, state: WaState) {
  const { state: authState, saveCreds } = await useMultiFileAuthState(authDir)
  const { version } = await fetchLatestBaileysVersion()
  const aktif = makeWASocket({
    version,
    browser: Browsers.ubuntu('Chrome'),
    auth: authState,
    logger: pino({ level: 'silent' }),
    markOnlineOnConnect: false,
    syncFullHistory: false,
    emitOwnEvents: false,
    connectTimeoutMs: 30_000,
    keepAliveIntervalMs: 25_000,
    cachedGroupMetadata: async (jid) => state.grupCache.get(jid),
  })
  return { aktif, saveCreds }
}

export async function mulaiWhatsApp(opsi: { config: AppConfig; pool: PoolDb }): Promise<WaController> {
  const authDir = resolve(import.meta.dir, '../../auth')
  const antreanChat = new AntreanChat()
  const rateLimit = new PenjagaRateLimit()
  const state: WaState = { lidKeNomor: new Map(), grupCache: new Map() }
  const aiDepsBase: AiDeps = {
    pool: opsi.pool, apiKey: opsi.config.nvidiaApiKey, model: opsi.config.aiModel, fallbackModel: opsi.config.aiFallbackModel,
    formBaseUrl: opsi.config.formBaseUrl, formSecret: opsi.config.formSecret, botNumbers: opsi.config.botNumbers, chatRiwayatJam: opsi.config.chatRiwayatJam,
  }
  let sock: WASocket | null = null
  let timerReconnect: ReturnType<typeof setTimeout> | null = null
  let statusSaatIni = 'connecting'
  let ditutup = false
  let percobaanReconnect = 0

  async function sambung(): Promise<void> {
    if (ditutup) return
    const { aktif, saveCreds } = await buatSocketBaru(authDir, state)
    sock = aktif
    const handlerDeps: HandlerDeps = {
      aktif, state, config: opsi.config, pool: opsi.pool, aiDepsBase,
      aiDepsAktif: buatAiDeps(aktif, { ...opsi, state, aiDepsBase, antreanChat, rateLimit }),
      antreanChat, rateLimit, siapSejakMs: Date.now(),
    }
    pasangEventWa(aktif, handlerDeps, saveCreds, {
      setStatus: (s) => { statusSaatIni = s },
      isDitutup: () => ditutup,
      resetBackoff: () => { percobaanReconnect = 0 },
      nextPercobaan: () => { percobaanReconnect += 1; return percobaanReconnect },
      onTerbuka: () => {
        handlerDeps.siapSejakMs = Date.now()
        void sinkronGrupDiamDiam(aktif, state, opsi.config, opsi.pool).catch((err) =>
          console.error('[WA Sync] Gagal sinkronisasi otomatis:', err instanceof Error ? err.message : err),
        )
      },
      jadwalkanSambung: (jedaMs) => {
        if (timerReconnect) clearTimeout(timerReconnect)
        timerReconnect = setTimeout(() => void sambung(), jedaMs)
      },
    })
  }

  await sambung()
  return {
    status: () => statusSaatIni,
    botNumbers: () => kumpulkanNomorBot(sock, opsi.config),
    tutup: () => {
      ditutup = true
      if (timerReconnect) clearTimeout(timerReconnect)
      try { sock?.end(undefined) } catch { /* ignore */ }
    },
  }
}
