import { ambilRiwayatChat, type PoolDb } from '../db'
import { ATURAN_FORMAT_WA, PERSONA_POINT } from './format-wa'
import { bersihkanJawaban, panggilNim, type ChatMessage, type ToolCall } from './nim'
import { jalankanTool, TOOL_DEFINITIONS, type DbRepo, type IngatkanGrupInput, type ToolContext } from './tools'

export { bersihkanJawaban }
export { buatPengumumanKeluar, buatPesanPengingatAlami, buatSambutanMasuk } from './pengumuman'

export type AiDeps = {
  pool: PoolDb
  apiKey: string
  model: string
  fallbackModel: string
  formBaseUrl: string
  formSecret: string
  botNumbers?: Set<string>
  getBotNumbers?: () => Set<string>
  chatRiwayatJam?: number
  fetchFn?: typeof fetch
  db?: DbRepo
  ingatkanDiGrup?: (opsi: IngatkanGrupInput) => Promise<{ ok: boolean; pesan: string }>
}

export type JawabInput = {
  chatKey: string
  teks: string
  jenisPesan?: 'teks' | 'gambar' | 'suara'
  senderNomor: string | null
  senderNama: string | null
  isAdmin: boolean
  isGroup: boolean
  grupNama?: string | null
}

function waktuWibSekarang(): string {
  return new Intl.DateTimeFormat('id-ID', {
    dateStyle: 'full',
    timeStyle: 'short',
    timeZone: 'Asia/Jakarta',
  }).format(new Date())
}

function buatSystemPrompt(input: JawabInput): string {
  const lokasi = input.isGroup
    ? `Grup WhatsApp${input.grupNama ? ` (${input.grupNama})` : ''}`
    : 'Chat Pribadi (DM)'
  return [
    PERSONA_POINT,
    '',
    'Panduan singkat:',
    '- Kalau ditanya soal data komunitas (profil, nomor, plat, jumlah, pengurus, pendaftar), cek dulu lewat pencarian/catatan resmi lalu sampaikan persis apa adanya tanpa mengarang.',
    '- Kalau anggota mengisi atau melengkapi data dirinya lewat chat, simpan lewat `simpan_data_diri`. Jika pengurus/admin meminta koreksi/update data anggota yang sudah ada tapi salah, pakai `simpan_data_diri` dengan `timpa: true`.',
    '- Untuk pendaftaran atau melengkapi data lewat web, bagikan link formulir (`buat_link_formulir`) hanya kalau memang relevan, dan jangan pernah menjanjikan japri duluan ke nomor yang belum chat duluan.',
    `- ${ATURAN_FORMAT_WA}`,
    '',
    `Konteks: ${waktuWibSekarang()} | ${lokasi} | ${input.senderNama || 'Rekan POINT'} (${input.senderNomor || 'nomor belum terbaca'}) | ${input.isAdmin ? 'Pengurus/Admin' : 'Anggota'}`,
  ].join('\n')
}

function susunMessages(
  systemPrompt: string,
  riwayat: { arah: 'masuk' | 'keluar'; isi: string }[],
  teks: string,
): ChatMessage[] {
  const messages: ChatMessage[] = [{ role: 'system', content: systemPrompt }]
  for (const item of riwayat) {
    if (!item.isi?.trim()) continue
    messages.push({ role: item.arah === 'masuk' ? 'user' : 'assistant', content: item.isi })
  }
  const terakhir = messages[messages.length - 1]
  if (!(terakhir && terakhir.role === 'user' && terakhir.content === teks)) {
    messages.push({ role: 'user', content: teks })
  }
  return messages
}

async function prosesToolCalls(
  calls: ToolCall[],
  toolCtx: ToolContext,
  messages: ChatMessage[],
): Promise<void> {
  for (const call of calls) {
    let args: Record<string, unknown> = {}
    try {
      args = call.function.arguments ? JSON.parse(call.function.arguments) : {}
    } catch {
      args = {}
    }
    const hasil = await jalankanTool(call.function.name, args, toolCtx).catch((err) =>
      JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }),
    )
    messages.push({ role: 'tool', tool_call_id: call.id, content: hasil })
  }
}

async function jalankanPutaranAi(
  messages: ChatMessage[],
  toolCtx: ToolContext,
  deps: AiDeps,
): Promise<string | null> {
  for (let putaran = 0; putaran < 5; putaran += 1) {
    const res = await panggilNim({
      apiKey: deps.apiKey, model: deps.model, fallbackModel: deps.fallbackModel,
      messages, tools: TOOL_DEFINITIONS, temperature: 0.85, maxTokens: 2500, fetchFn: deps.fetchFn,
    })
    if (res.tool_calls && res.tool_calls.length > 0) {
      messages.push({ role: 'assistant', content: res.content || null, tool_calls: res.tool_calls })
      await prosesToolCalls(res.tool_calls, toolCtx, messages)
      continue
    }
    const bersih = bersihkanJawaban(res.content)
    if (bersih) return bersih
    break
  }
  const penutup = await panggilNim({
    apiKey: deps.apiKey, model: deps.model, fallbackModel: deps.fallbackModel,
    messages, temperature: 0.85, maxTokens: 2000, fetchFn: deps.fetchFn,
  })
  return bersihkanJawaban(penutup.content) || null
}

function normalisasiPromptPesan(input: JawabInput): string {
  if (input.teks.trim()) return input.teks
  if (input.jenisPesan === 'gambar') return '[Mengirim gambar/foto tanpa teks keterangan]'
  if (input.jenisPesan === 'suara') return '[Mengirim pesan suara/voice note]'
  return '[Menyapa / memanggil tanpa menuliskan pesan]'
}

export async function jawabPesan(input: JawabInput, deps: AiDeps): Promise<string> {
  const riwayat = input.chatKey
    ? await ambilRiwayatChat(deps.pool, input.chatKey, 8, deps.chatRiwayatJam ?? 4).catch(() => [])
    : []
  const promptIsi = normalisasiPromptPesan(input)
  const messages = susunMessages(buatSystemPrompt(input), riwayat, promptIsi)
  const toolCtx: ToolContext = {
    pool: deps.pool, chatKey: input.chatKey, senderNomor: input.senderNomor, senderNama: input.senderNama,
    isAdmin: input.isAdmin, isGroup: input.isGroup,
    formBaseUrl: deps.formBaseUrl, formSecret: deps.formSecret,
    botNumbers: deps.botNumbers, getBotNumbers: deps.getBotNumbers,
    ingatkanDiGrup: deps.ingatkanDiGrup, db: deps.db,
  }
  try {
    const hasil = await jalankanPutaranAi(messages, toolCtx, deps)
    if (hasil) return hasil
  } catch (err) {
    console.error('[AI] jawabPesan error:', err instanceof Error ? err.message : err)
  }
  return 'Sebentar ya, sinyal lagi agak ngadat nih. Coba kirim ulang sebentar lagi.'
}
