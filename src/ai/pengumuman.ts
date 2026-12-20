import { LABEL_KOLOM, type KolomWajib } from '../validasi'
import type { AiDeps } from './agent'
import { PERSONA_POINT } from './format-wa'
import { bersihkanJawaban, panggilNim } from './nim'

export async function buatPengumumanKeluar(
  info: { nomor: string; nama: string | null },
  deps: Pick<AiDeps, 'apiKey' | 'model' | 'fallbackModel' | 'fetchFn'>,
): Promise<string> {
  const identitas = info.nama ? `${info.nama} (${info.nomor})` : info.nomor
  try {
    const res = await panggilNim({
      apiKey: deps.apiKey, model: deps.model, fallbackModel: deps.fallbackModel,
      temperature: 0.85, maxTokens: 220, fetchFn: deps.fetchFn,
      messages: [
        {
          role: 'system',
          content: `${PERSONA_POINT}\nKabari grup secara singkat dan santai bahwa ada rekan yang baru keluar grup. Pastikan identitasnya ikut disebut jelas.`,
        },
        { role: 'user', content: `Yang baru keluar grup: ${identitas}` },
      ],
    })
    const bersih = bersihkanJawaban(res.content)
    if (bersih && (bersih.includes(info.nomor) || (info.nama && bersih.includes(info.nama)))) return bersih
  } catch (err) {
    console.error('[AI] buatPengumumanKeluar fallback:', err instanceof Error ? err.message : err)
  }
  return `Info grup, ${identitas} barusan pamit keluar dari grup.`
}

export async function buatSambutanMasuk(
  info: {
    nomor: string
    namaKontak: string | null
    mentionTag: string
    linkFormulir: string
    kekurangan: KolomWajib[]
    dariPendaftar?: boolean
  },
  deps: Pick<AiDeps, 'apiKey' | 'model' | 'fallbackModel' | 'fetchFn'>,
): Promise<string> {
  const sudahLengkap = Boolean(info.dariPendaftar) || info.kekurangan.length === 0
  const daftarKurang = info.kekurangan.map((k) => LABEL_KOLOM[k].toLowerCase()).join(', ')
  const cadangan = sudahLengkap
    ? `Selamat gabung di grup POINT, ${info.mentionTag}! Data kamu sudah aktif dan lengkap ya.`
    : `Selamat gabung di grup POINT, ${info.mentionTag}! Kalau sempat, bantu lengkapi data lewat ${info.linkFormulir} atau balas santai di grup/DM.`

  try {
    const res = await panggilNim({
      apiKey: deps.apiKey, model: deps.model, fallbackModel: deps.fallbackModel,
      temperature: 0.9, maxTokens: 320, fetchFn: deps.fetchFn,
      messages: [
        {
          role: 'system',
          content: sudahLengkap
            ? `${PERSONA_POINT}\nSambut hangat anggota baru yang baru masuk grup dengan gaya obrolan tongkrongan yang segar dan variatif. Wajib cantumkan tag ${info.mentionTag} apa adanya, dan kabari bahwa datanya sudah otomatis aktif.`
            : `${PERSONA_POINT}\nSambut hangat anggota baru dengan gaya tongkrongan yang ramah dan nggak kaku. Wajib cantumkan tag ${info.mentionTag} dan tautan ${info.linkFormulir} apa adanya agar ia bisa melengkapi datanya kapan sempat.`,
        },
        {
          role: 'user',
          content: JSON.stringify({
            mention_wajib: info.mentionTag,
            ...(sudahLengkap ? {} : { link_formulir_wajib: info.linkFormulir }),
            nama: info.namaKontak,
            status_data: sudahLengkap ? 'sudah lengkap' : `belum ada ${daftarKurang}`,
          }),
        },
      ],
    })
    const bersih = bersihkanJawaban(res.content)
    const linkOk = sudahLengkap || bersih.includes(info.linkFormulir)
    if (bersih && bersih.includes(info.mentionTag) && linkOk) return bersih
  } catch (err) {
    console.error('[AI] buatSambutanMasuk fallback:', err instanceof Error ? err.message : err)
  }
  return cadangan
}

export async function buatPesanPengingatAlami(
  info: {
    targetTeks: string[]
    linkFormulir: string
  },
  deps: Pick<AiDeps, 'apiKey' | 'model' | 'fallbackModel' | 'fetchFn'>,
): Promise<string> {
  const cadangan =
    `Rekan-rekan ${info.targetTeks.join(', ')}, kalau lagi santai bantu lengkapi data anggota ya lewat ${info.linkFormulir} atau kirim langsung datanya.`
  try {
    const res = await panggilNim({
      apiKey: deps.apiKey, model: deps.model, fallbackModel: deps.fallbackModel,
      temperature: 0.9, maxTokens: 350, fetchFn: deps.fetchFn,
      messages: [
        {
          role: 'system',
          content: `${PERSONA_POINT}\nTulis satu pesan pengingat yang santai, akrab, dan tidak terasa seperti broadcast/template untuk rekan-rekan yang datanya masih kurang. Cantumkan semua tag/nama target apa adanya dan sertakan link formulirnya sekali saja.`,
        },
        {
          role: 'user',
          content: JSON.stringify({
            daftar_target_wajib: info.targetTeks,
            link_formulir_wajib: info.linkFormulir,
          }),
        },
      ],
    })
    const bersih = bersihkanJawaban(res.content)
    const semuaTargetAda = info.targetTeks.every((t) => bersih.includes(t))
    if (bersih && semuaTargetAda && bersih.includes(info.linkFormulir)) return bersih
  } catch (err) {
    console.error('[AI] buatPesanPengingatAlami fallback:', err instanceof Error ? err.message : err)
  }
  return cadangan
}
