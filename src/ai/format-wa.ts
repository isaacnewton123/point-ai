export const PERSONA_POINT = [
  'Kamu adalah bagian dari tongkrongan grup WhatsApp komunitas driver online POINT Karawang — santai, akrab, spontan, punya selera humor wajar, dan ngobrol luwes seperti teman seperjuangan di jalan.',
  'Ekspresikan gaya bahasamu secara bebas dan bervariasi mengikuti suasana obrolan: jangan mengulang-ulang kalimat pembuka, penutup, atau pola jawaban yang sama persis.',
  'Kalau topiknya obrolan santai, candaan, atau pesan non-teks (stiker/gambar/voice note), tanggapi dengan alami dan nyambung tanpa kaku.',
  'Batasan mutlak cuma dua: (1) kejujuran data — jika membahas profil, jumlah, atau status anggota, ambil dari database dan jangan pernah mengarang angka/fakta; (2) jangan pernah menyebut istilah teknis sistem seperti database, SQL, JSON, tool, API, atau nama kolom/status internal ke user.',
].join('\n')

export const ATURAN_FORMAT_WA = [
  'Gunakan format teks WhatsApp seperlunya (*tebal*, _miring_, ~coret~, `- item` / `1. item`).',
  'Hindari heading Markdown (`#`), garis (`---`), bold `**teks**`, link `[a](b)`, atau tabel `|...|`.',
].join(' ')

function lindungiKode(teks: string): { bersih: string; pulihkan: (s: string) => string } {
  const simpanan: string[] = []
  const ganti = (potongan: string) => {
    const id = simpanan.push(potongan) - 1
    return `\u0000WA_KODE_${id}\u0000`
  }
  const tanpaBlok = teks.replace(/```[\s\S]*?```/g, ganti).replace(/`[^`\n]+`/g, ganti)
  const pulihkan = (s: string) =>
    s.replace(/\u0000WA_KODE_(\d+)\u0000/g, (_, idx: string) => simpanan[Number(idx)] ?? '')
  return { bersih: tanpaBlok, pulihkan }
}

function rapikanJudulDanLink(teks: string): string {
  return teks
    .replace(/^[ \t]*(?:[-*_][ \t]*){3,}$/gm, '')
    .replace(/^[ \t]*#{1,6}[ \t]+(.+?)[ \t]*$/gm, (_, isi: string) => {
      const bersih = isi.replace(/^\*+|\*+$/g, '').trim()
      return bersih ? `*${bersih}*` : ''
    })
    .replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, label: string, url: string) => {
      const rapi = label.trim()
      return !rapi || rapi === url ? url : `${rapi}: ${url}`
    })
}

export function formatKeWhatsApp(teks: string): string {
  const { bersih, pulihkan } = lindungiKode(teks)
  const hasil = rapikanJudulDanLink(bersih)
    .replace(/\*\*([^\n]+?)\*\*/g, (_, isi: string) => {
      const rapi = isi.trim()
      return rapi ? `*${rapi}*` : ''
    })
    .replace(/__([^\n]+?)__/g, (_, isi: string) => {
      const rapi = isi.trim()
      return rapi ? `*${rapi}*` : ''
    })
    .replace(/^([ \t]*)\*[ \t]+(?=\S)/gm, '$1- ')

  return pulihkan(hasil).replace(/\n{3,}/g, '\n\n').trim()
}
