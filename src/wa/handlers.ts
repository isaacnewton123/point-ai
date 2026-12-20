import { randomUUID } from 'node:crypto'
import type { GroupParticipant, ParticipantAction, WAMessage, WASocket } from '@whiskeysockets/baileys'
import { buatPengumumanKeluar, buatSambutanMasuk, jawabPesan, type AiDeps } from '../ai/agent'
import type { AppConfig } from '../config'
import { catatPesan, tandaiKeluarGrup, tandaiMasukGrup, type PoolDb } from '../db'
import type { KolomWajib } from '../validasi'
import { AntreanChat, kirimSepertiManusia, type PenjagaRateLimit } from './human'
import {
  bersihkanJidUser,
  cekAdminGrup,
  ekstrakIsiPesan,
  jidKeNomorLangsung,
  muatMetadataGrup,
  selesaikanNomorPeserta,
  type IsiPesan,
  type WaState,
} from './jid'

export type HandlerDeps = {
  aktif: WASocket
  state: WaState
  config: AppConfig
  pool: PoolDb
  aiDepsBase: AiDeps
  aiDepsAktif: AiDeps
  antreanChat: AntreanChat
  rateLimit: PenjagaRateLimit
  siapSejakMs: number
}

const SEMUA_WAJIB: KolomWajib[] = ['nama_lengkap', 'tanggal_lahir', 'alamat', 'plat', 'tipe_warna_unit']
const TOLERANSI_PESAN_LAMA_MS = 15_000
const JEDA_SIAP_AWAL_MS = 4_000

export function apakahNomorBot(
  nomor: string | null,
  jid: string | null | undefined,
  aktif: WASocket,
  config: AppConfig,
): boolean {
  if (nomor && config.botNumbers.has(nomor)) return true
  const botNomor = jidKeNomorLangsung(aktif.user?.id)
  if (nomor && botNomor && nomor === botNomor) return true
  const target = bersihkanJidUser(jid)
  if (!target) return false
  return target === bersihkanJidUser(aktif.user?.id) || target === bersihkanJidUser(aktif.user?.lid)
}

function ambilTimestampPesanMs(msg: WAMessage): number | null {
  const raw = msg.messageTimestamp
  if (raw === null || raw === undefined) return null
  if (typeof raw === 'number') return raw > 1e12 ? raw : raw * 1000
  if (typeof raw === 'bigint') return Number(raw) * 1000
  if (typeof raw === 'object' && 'toNumber' in raw && typeof raw.toNumber === 'function') {
    const val = raw.toNumber()
    return val > 1e12 ? val : val * 1000
  }
  return null
}

async function prosesPesertaKeluar(
  deps: HandlerDeps,
  grupJid: string,
  bersihJid: string,
  nomor: string | null,
): Promise<void> {
  const { anggota } = nomor ? await tandaiKeluarGrup(deps.pool, nomor, bersihJid) : { anggota: null }
  const identitas = nomor ?? bersihJid
  const nama = anggota?.nama_lengkap ?? anggota?.nama_kontak ?? null
  const teks = await buatPengumumanKeluar({ nomor: identitas, nama }, deps.aiDepsBase)
  const msgId = await kirimSepertiManusia(deps.aktif, {
    jid: grupJid,
    teks,
    mentions: [bersihJid],
    rateLimit: deps.rateLimit,
  })
  if (!msgId) return
  await catatPesan(deps.pool, {
    chatKey: grupJid,
    arah: 'keluar',
    jenis: 'teks',
    isi: teks,
    waMessageId: msgId ?? `keluar-${randomUUID()}`,
  })
}

async function prosesPesertaMasuk(
  deps: HandlerDeps,
  grupJid: string,
  bersihJid: string,
  nomor: string | null,
): Promise<void> {
  let kekurangan: KolomWajib[] = [...SEMUA_WAJIB]
  let namaKontak: string | null = null
  let dariPendaftar = false
  if (nomor) {
    const res = await tandaiMasukGrup(deps.pool, nomor, null, bersihJid)
    kekurangan = res.anggota.kekurangan
    namaKontak = res.anggota.nama_lengkap ?? res.anggota.nama_kontak
    dariPendaftar = res.dariPendaftar
  }
  console.log(`[WA] Peserta masuk grup ${grupJid}: ${nomor ?? bersihJid} (dariPendaftar=${dariPendaftar})`)
  const linkFormulir = `${deps.config.formBaseUrl}/formulir`
  const teks = await buatSambutanMasuk(
    {
      nomor: nomor ?? bersihJid,
      namaKontak,
      mentionTag: `@${bersihJid.split('@')[0]}`,
      linkFormulir,
      kekurangan,
      dariPendaftar,
    },
    deps.aiDepsBase,
  )
  const msgId = await kirimSepertiManusia(deps.aktif, {
    jid: grupJid,
    teks,
    mentions: [bersihJid],
    rateLimit: deps.rateLimit,
  })
  if (!msgId) return
  await catatPesan(deps.pool, {
    chatKey: grupJid,
    arah: 'keluar',
    jenis: 'teks',
    isi: teks,
    waMessageId: msgId ?? `masuk-${randomUUID()}`,
  })
}

export async function tanganiPerubahanPeserta(
  deps: HandlerDeps,
  ev: { id: string; participants: (string | GroupParticipant)[]; action: ParticipantAction },
): Promise<void> {
  if (deps.config.grupJid && ev.id !== deps.config.grupJid) return
  if (ev.action !== 'add' && ev.action !== 'remove') return
  if (Date.now() < deps.siapSejakMs + JEDA_SIAP_AWAL_MS) return

  await deps.antreanChat.jalankan(ev.id, async () => {
    await muatMetadataGrup(deps.aktif, deps.state, ev.id, true)
    for (const peserta of ev.participants) {
      const rawId = typeof peserta === 'string' ? peserta : peserta.id
      const altJid = typeof peserta === 'string' ? null : (peserta.phoneNumber ?? null)
      const bersihJid = bersihkanJidUser(rawId) ?? rawId
      const nomor = await selesaikanNomorPeserta(deps.aktif, deps.state, bersihJid, altJid, ev.id, deps.pool)
      if (apakahNomorBot(nomor, bersihJid, deps.aktif, deps.config)) continue
      if (ev.action === 'remove') await prosesPesertaKeluar(deps, ev.id, bersihJid, nomor)
      else await prosesPesertaMasuk(deps, ev.id, bersihJid, nomor)
    }
  })
}

function apakahBotDipanggil(isi: IsiPesan, aktif: WASocket): { dipanggil: boolean; hapusTag: (t: string) => string } {
  const botJid = bersihkanJidUser(aktif.user?.id)
  const botLid = bersihkanJidUser(aktif.user?.lid)
  const botUser = botJid?.split('@')[0] ?? ''
  const botLidUser = botLid?.split('@')[0] ?? ''

  const diMeta = isi.mentionedJid.some((m) => {
    const c = bersihkanJidUser(m)
    return c === botJid || c === botLid
  })
  const balasKeBot = Boolean(
    isi.quotedParticipant &&
      (bersihkanJidUser(isi.quotedParticipant) === botJid ||
        bersihkanJidUser(isi.quotedParticipant) === botLid),
  )
  const diTeks = Boolean(
    isi.teks && ((botUser && isi.teks.includes(`@${botUser}`)) || (botLidUser && isi.teks.includes(`@${botLidUser}`))),
  )
  const hapusTag = (teks: string) => {
    let hasil = teks.trim()
    if (botUser) hasil = hasil.replaceAll(`@${botUser}`, '').trim()
    if (botLidUser) hasil = hasil.replaceAll(`@${botLidUser}`, '').trim()
    return hasil
  }
  return { dipanggil: diMeta || balasKeBot || diTeks, hapusTag }
}

async function kirimBalasanMasuk(
  deps: HandlerDeps,
  opsi: {
    msg: WAMessage
    jid: string
    isGroup: boolean
    pengirimJid: string
    chatKey: string
    teksBersih: string
    balasan: string
  },
): Promise<void> {
  const outId = await kirimSepertiManusia(deps.aktif, {
    jid: opsi.jid,
    teks: opsi.balasan,
    panjangMasuk: opsi.teksBersih.length,
    mentions: opsi.isGroup && opsi.pengirimJid ? [opsi.pengirimJid] : undefined,
    quoted: opsi.isGroup ? opsi.msg : undefined,
    readKey: opsi.msg.key,
    rateLimit: deps.rateLimit,
  })
  if (!outId) return
  console.log(`[WA] Balasan terkirim ke ${opsi.chatKey} (${opsi.balasan.length} karakter)`)
  await catatPesan(deps.pool, {
    chatKey: opsi.chatKey,
    arah: 'keluar',
    jenis: 'teks',
    isi: opsi.balasan,
    waMessageId: outId,
  })
}

async function prosesPesanMasuk(
  deps: HandlerDeps,
  msg: WAMessage,
  isi: IsiPesan,
  hapusTag: (t: string) => string,
): Promise<void> {
  const jid = msg.key.remoteJid!
  const isGroup = jid.endsWith('@g.us')
  const key = msg.key as typeof msg.key & { participantAlt?: string; remoteJidAlt?: string }
  const pengirimJid = isGroup ? (key.participant ?? jid) : jid
  const senderNomor = await selesaikanNomorPeserta(
    deps.aktif,
    deps.state,
    pengirimJid,
    isGroup ? key.participantAlt : key.remoteJidAlt,
    isGroup ? jid : null,
    deps.pool,
  )
  if (apakahNomorBot(senderNomor, pengirimJid, deps.aktif, deps.config)) return

  const meta = isGroup ? await muatMetadataGrup(deps.aktif, deps.state, jid) : null
  const isAdmin =
    Boolean(senderNomor && deps.config.adminNumbers.has(senderNomor)) ||
    (isGroup && cekAdminGrup(meta, pengirimJid, senderNomor))

  const chatKey = isGroup ? jid : (senderNomor ?? jid)
  const teksBersih = hapusTag(isi.teks ?? '')
  const baruMasuk = await catatPesan(deps.pool, {
    chatKey, arah: 'masuk', jenis: isi.jenis, isi: teksBersih || isi.teks, waMessageId: msg.key.id ?? `in-${randomUUID()}`,
  })
  if (!baruMasuk) return
  console.log(`[WA] Pesan masuk (${isGroup ? 'grup' : 'DM'}) dari ${senderNomor ?? pengirimJid}: "${(teksBersih || isi.jenis).slice(0, 60)}"`)

  const balasan = await jawabPesan(
    {
      chatKey, teks: teksBersih, jenisPesan: isi.jenis, senderNomor,
      senderNama: msg.pushName?.trim() || null, isAdmin, isGroup, grupNama: meta?.subject ?? null,
    },
    deps.aiDepsAktif,
  )
  await kirimBalasanMasuk(deps, { msg, jid, isGroup, pengirimJid, chatKey, teksBersih, balasan })
}

export async function tanganiPesanUpsert(
  deps: HandlerDeps,
  upsert: { messages: WAMessage[]; type: string },
): Promise<void> {
  if (upsert.type !== 'notify') return
  for (const msg of upsert.messages) {
    const jid = msg.key?.remoteJid
    if (!jid || msg.key.fromMe) continue
    if (jid === 'status@broadcast' || jid.endsWith('@broadcast') || jid.endsWith('@newsletter')) continue

    const tsMs = ambilTimestampPesanMs(msg)
    if (tsMs !== null && tsMs < deps.siapSejakMs - TOLERANSI_PESAN_LAMA_MS) continue

    const isGroup = jid.endsWith('@g.us')
    if (isGroup && deps.config.grupJid && jid !== deps.config.grupJid) continue

    const isi = ekstrakIsiPesan(msg)
    const { dipanggil, hapusTag } = apakahBotDipanggil(isi, deps.aktif)
    if (isGroup && !dipanggil) continue

    await deps.antreanChat.jalankan(jid, () => prosesPesanMasuk(deps, msg, isi, hapusTag))
  }
}
