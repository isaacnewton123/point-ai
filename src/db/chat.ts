import type { PesanChatRow, PoolDb } from './pool'

export async function catatPesan(
  pool: PoolDb,
  pesan: {
    chatKey: string
    arah: 'masuk' | 'keluar'
    jenis: 'teks' | 'gambar' | 'suara'
    isi: string | null
    waMessageId: string
  },
): Promise<boolean> {
  const res = await pool.query(
    `
    insert into pesan_chat (terjadi_pada, arah, nomor, jenis, isi, wa_message_id)
    values (now(), $1, $2, $3, $4, $5)
    on conflict (wa_message_id) do nothing
    returning id
    `,
    [pesan.arah, pesan.chatKey, pesan.jenis, pesan.isi, pesan.waMessageId],
  )
  return res.rowCount === 1
}

export async function ambilRiwayatChat(
  pool: PoolDb,
  chatKey: string,
  limit = 8,
  maxUsiaJam = 4,
): Promise<PesanChatRow[]> {
  const jam = Math.max(1, Math.floor(maxUsiaJam))
  const res = await pool.query<PesanChatRow>(
    `
    select arah, isi, terjadi_pada::text
    from (
      select arah, isi, terjadi_pada
      from pesan_chat
      where nomor = $1
        and isi is not null
        and isi <> ''
        and terjadi_pada >= now() - ($3 * interval '1 hour')
      order by terjadi_pada desc
      limit $2
    ) sub
    order by terjadi_pada asc
    `,
    [chatKey, limit, jam],
  )
  return res.rows
}
