import type { WAMessage, WAMessageKey, WASocket } from '@whiskeysockets/baileys'

export function acakMs(min: number, max: number): number {
  const bawah = Math.min(min, max)
  const atas = Math.max(min, max)
  return Math.floor(bawah + Math.random() * (atas - bawah + 1))
}

export function acakManusiawiMs(min: number, max: number): number {
  const bawah = Math.min(min, max)
  const atas = Math.max(min, max)
  const rata = (Math.random() + Math.random() + Math.random()) / 3
  return Math.floor(bawah + rata * (atas - bawah + 1))
}

export function tidur(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export class AntreanChat {
  private readonly antrean = new Map<string, Promise<void>>()

  jalankan<T>(kunci: string, tugas: () => Promise<T>): Promise<T> {
    const sebelum = this.antrean.get(kunci) ?? Promise.resolve()
    const berikut = sebelum.then(tugas, tugas)
    const penjaga = berikut.then(
      () => undefined,
      () => undefined,
    )
    this.antrean.set(kunci, penjaga)
    void penjaga.finally(() => {
      if (this.antrean.get(kunci) === penjaga) {
        this.antrean.delete(kunci)
      }
    })
    return berikut
  }
}

export class PenjagaRateLimit {
  private kirimGlobal: number[] = []
  private kirimPerChat = new Map<string, number[]>()
  private terakhirKirimMs = 0

  constructor(
    private readonly opsi = {
      jedaGlobalMinMs: 3_500,
      jedaGlobalMaxMs: 7_500,
      maksPerJamGlobal: 30,
      maksPerHariGlobal: 160,
      maksPerJamChat: 10,
    },
  ) {}

  bolehKirim(chatKey: string, sekarangMs = Date.now()): { ok: boolean; alasan?: string; tungguMs?: number } {
    this.pangkasRiwayat(sekarangMs)

    if (this.kirimGlobal.length >= this.opsi.maksPerHariGlobal) {
      return { ok: false, alasan: 'Batas pengiriman harian tercapai demi keamanan akun.' }
    }

    const satuJamLalu = sekarangMs - 3_600_000
    const jamGlobal = this.kirimGlobal.filter((t) => t >= satuJamLalu).length
    if (jamGlobal >= this.opsi.maksPerJamGlobal) {
      return { ok: false, alasan: 'Batas pengiriman per jam tercapai demi keamanan akun.' }
    }

    const riwayatChat = (this.kirimPerChat.get(chatKey) ?? []).filter((t) => t >= satuJamLalu)
    if (riwayatChat.length >= this.opsi.maksPerJamChat) {
      return { ok: false, alasan: 'Chat ini sudah mencapai batas interaksi per jam.' }
    }

    const targetJeda = acakManusiawiMs(this.opsi.jedaGlobalMinMs, this.opsi.jedaGlobalMaxMs)
    const selisih = sekarangMs - this.terakhirKirimMs
    const tungguMs = this.terakhirKirimMs > 0 && selisih < targetJeda ? targetJeda - selisih : 0
    return { ok: true, tungguMs }
  }

  catatTerkirim(chatKey: string, sekarangMs = Date.now()): void {
    this.pangkasRiwayat(sekarangMs)
    this.terakhirKirimMs = sekarangMs
    this.kirimGlobal.push(sekarangMs)
    const list = this.kirimPerChat.get(chatKey) ?? []
    list.push(sekarangMs)
    this.kirimPerChat.set(chatKey, list)
  }

  private pangkasRiwayat(sekarangMs: number): void {
    const satuHariLalu = sekarangMs - 86_400_000
    this.kirimGlobal = this.kirimGlobal.filter((t) => t >= satuHariLalu)
    for (const [kunci, list] of this.kirimPerChat.entries()) {
      const aktif = list.filter((t) => t >= satuHariLalu)
      if (aktif.length === 0) this.kirimPerChat.delete(kunci)
      else this.kirimPerChat.set(kunci, aktif)
    }
  }
}

export function durasiBacaMs(panjangPesanMasuk: number): number {
  const dasar = Math.min(Math.max(panjangPesanMasuk * 22, 1_100), 4_500)
  return dasar + acakManusiawiMs(400, 1_800)
}

export function durasiMengetikMs(panjangTeks: number): number {
  const kecepatanAcak = acakManusiawiMs(32, 54)
  const dasar = Math.min(Math.max(panjangTeks * kecepatanAcak, 1_600), 8_500)
  return dasar + acakManusiawiMs(250, 1_200)
}

async function simulasiMengetikManusiawi(sock: WASocket, jid: string, panjangTeks: number): Promise<void> {
  const totalMs = durasiMengetikMs(panjangTeks)
  try {
    await sock.sendPresenceUpdate('composing', jid)
  } catch {
    // Abaikan bila status mengetik gagal
  }

  if (totalMs > 4_800) {
    const bagianAwal = Math.floor(totalMs * 0.55)
    await tidur(bagianAwal)
    try {
      await sock.sendPresenceUpdate('paused', jid)
    } catch {
      // Abaikan
    }
    await tidur(acakManusiawiMs(450, 1_100))
    try {
      await sock.sendPresenceUpdate('composing', jid)
    } catch {
      // Abaikan
    }
    await tidur(totalMs - bagianAwal)
  } else {
    await tidur(totalMs)
  }
}

export async function kirimSepertiManusia(
  sock: WASocket,
  opsi: {
    jid: string
    teks: string
    panjangMasuk?: number
    mentions?: string[]
    quoted?: WAMessage
    readKey?: WAMessageKey
    rateLimit?: PenjagaRateLimit
  },
): Promise<string | null> {
  if (opsi.rateLimit) {
    const cek = opsi.rateLimit.bolehKirim(opsi.jid)
    if (!cek.ok) {
      console.warn(`[WA] Pengiriman ditahan rate-limit (${opsi.jid}): ${cek.alasan}`)
      return null
    }
    if (cek.tungguMs && cek.tungguMs > 0) {
      await tidur(cek.tungguMs)
    }
  }

  if (opsi.readKey) {
    await tidur(durasiBacaMs(opsi.panjangMasuk ?? 20))
    try {
      await sock.readMessages([opsi.readKey])
    } catch {
      // Abaikan bila gagal mengirim read receipt
    }
    await tidur(acakManusiawiMs(900, 2_400))
  } else {
    await tidur(acakManusiawiMs(900, 2_200))
  }

  await simulasiMengetikManusiawi(sock, opsi.jid, opsi.teks.length)

  const terkirim = await sock.sendMessage(
    opsi.jid,
    {
      text: opsi.teks,
      ...(opsi.mentions && opsi.mentions.length > 0 ? { mentions: opsi.mentions } : {}),
    },
    opsi.quoted ? { quoted: opsi.quoted } : undefined,
  )

  opsi.rateLimit?.catatTerkirim(opsi.jid)

  try {
    await sock.sendPresenceUpdate('paused', opsi.jid)
  } catch {
    // Abaikan
  }

  return terkirim?.key?.id ?? null
}
