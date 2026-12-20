import { randomUUID } from 'node:crypto'
import type { GroupMetadata, WASocket } from '@whiskeysockets/baileys'
import { buatPesanPengingatAlami, type AiDeps } from '../ai/agent'
import { catatPesan, daftarBelumLengkap, type AnggotaRow, type PoolDb } from '../db'
import { LABEL_KOLOM } from '../validasi'
import { AntreanChat, kirimSepertiManusia, type PenjagaRateLimit } from './human'
import { bersihkanJidUser, jidKeNomorLangsung, muatMetadataGrup, type WaState } from './jid'

export type FilterPengingat = 'semua' | 'sebagian' | 'kosong_total'

export type PengingatOpsi = {
  sock: WASocket
  state: WaState
  pool: PoolDb
  antreanChat: AntreanChat
  rateLimit: PenjagaRateLimit
  aiDeps: Pick<AiDeps, 'apiKey' | 'model' | 'fallbackModel' | 'fetchFn'>
  formBaseUrl: string
  grupJid: string | null
  filter?: FilterPengingat
  limit?: number
  kecualiNomor?: Set<string>
  getKecualiNomor?: () => Set<string>
}

const COOLDOWN_PENGINGAT_MS = 60 * 60 * 1000
const terakhirPengingatPerGrup = new Map<string, number>()

function petakanNomorKeJid(meta: GroupMetadata | null, state: WaState): Map<string, string> {
  const peta = new Map<string, string>()
  for (const [lid, nomor] of state.lidKeNomor.entries()) {
    if (!peta.has(nomor)) peta.set(nomor, lid)
  }
  if (!meta) return peta
  for (const p of meta.participants) {
    const item = p as typeof p & { phoneNumber?: string }
    const nomor = jidKeNomorLangsung(item.phoneNumber) ?? jidKeNomorLangsung(item.id)
    const jid = bersihkanJidUser(item.id) ?? bersihkanJidUser(item.lid)
    if (nomor && jid) peta.set(nomor, jid)
  }
  return peta
}

function susunTargetPengingat(
  kandidat: AnggotaRow[],
  nomorKeJid: Map<string, string>,
): { targetTeks: string[]; mentions: string[] } {
  const mentions: string[] = []
  const targetTeks = kandidat.map((a) => {
    const nama = a.nama_lengkap || a.nama_kontak || a.nomor
    const kurang = a.kekurangan.map((k) => LABEL_KOLOM[k].toLowerCase()).join(', ')
    const jid = nomorKeJid.get(a.nomor) ?? bersihkanJidUser(a.wa_id) ?? undefined
    if (jid && !mentions.includes(jid)) mentions.push(jid)
    const sebutan = jid ? `@${jid.split('@')[0]}` : nama
    return `${sebutan} (${nama}, kurang ${kurang})`
  })
  return { targetTeks, mentions }
}

export async function kirimPengingatGrup(opsi: PengingatOpsi): Promise<{ ok: boolean; pesan: string }> {
  const grupJid = opsi.grupJid?.trim() ?? ''
  if (!grupJid.endsWith('@g.us')) {
    return {
      ok: false,
      pesan: 'Jalankan perintah ini dari dalam grup POINT (atau atur GRUP_JID di .env).',
    }
  }

  const terakhir = terakhirPengingatPerGrup.get(grupJid) ?? 0
  if (Date.now() - terakhir < COOLDOWN_PENGINGAT_MS) {
    return {
      ok: false,
      pesan: 'Pengingat grup baru saja dikirim sebelumnya. Beri jeda minimal 1 jam agar tidak terkesan spam.',
    }
  }

  const batas = Math.min(Math.max(Math.floor(opsi.limit ?? 3), 1), 5)
  const semua = await daftarBelumLengkap(opsi.pool, opsi.filter ?? 'semua')
  const kecuali = opsi.getKecualiNomor ? opsi.getKecualiNomor() : opsi.kecualiNomor
  const kandidat = semua
    .filter((a) => !kecuali?.has(a.nomor))
    .slice(0, batas)

  if (kandidat.length === 0) {
    return { ok: true, pesan: 'Semua anggota aktif sudah lengkap datanya!' }
  }

  const meta = await muatMetadataGrup(opsi.sock, opsi.state, grupJid, true)
  const nomorKeJid = petakanNomorKeJid(meta, opsi.state)
  const linkFormulir = `${opsi.formBaseUrl}/formulir`
  const { targetTeks, mentions } = susunTargetPengingat(kandidat, nomorKeJid)
  const teks = await buatPesanPengingatAlami({ targetTeks, linkFormulir }, opsi.aiDeps)

  const msgId = await opsi.antreanChat.jalankan(grupJid, () =>
    kirimSepertiManusia(opsi.sock, { jid: grupJid, teks, mentions, rateLimit: opsi.rateLimit }),
  )
  if (!msgId) {
    return { ok: false, pesan: 'Pengiriman pengingat ditahan oleh pembatas frekuensi aman.' }
  }

  terakhirPengingatPerGrup.set(grupJid, Date.now())
  await catatPesan(opsi.pool, {
    chatKey: grupJid,
    arah: 'keluar',
    jenis: 'teks',
    isi: teks,
    waMessageId: msgId ?? `ingat-${randomUUID()}`,
  })
  console.log(`[Pengingat] Terkirim ke grup ${grupJid} (${kandidat.length} anggota, ${mentions.length} mention)`)
  return {
    ok: true,
    pesan: `Pengingat santai sudah dikirim di grup untuk ${kandidat.length} anggota.`,
  }
}
