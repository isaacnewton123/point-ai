import { expect, test } from 'bun:test'
import type { WAMessage, WASocket } from '@whiskeysockets/baileys'
import type { AppConfig } from '../src/config'
import type { PoolDb } from '../src/db'
import { apakahBotDipanggil, apakahNomorBot, tanganiPesanUpsert, type HandlerDeps } from '../src/wa/handlers'
import { AntreanChat, PenjagaRateLimit } from '../src/wa/human'

test('PenjagaRateLimit membatasi spam per chat dan global secara aman', () => {
  const rl = new PenjagaRateLimit({
    jedaGlobalMinMs: 1000,
    jedaGlobalMaxMs: 1000,
    maksPerJamGlobal: 5,
    maksPerHariGlobal: 10,
    maksPerJamChat: 2,
  })
  const t0 = 1_700_000_000_000
  expect(rl.bolehKirim('chat-a', t0).ok).toBe(true)
  rl.catatTerkirim('chat-a', t0)
  expect(rl.bolehKirim('chat-a', t0 + 200).tungguMs).toBeGreaterThan(0)
  rl.catatTerkirim('chat-a', t0 + 2000)
  expect(rl.bolehKirim('chat-a', t0 + 4000).ok).toBe(false)
  expect(rl.bolehKirim('chat-b', t0 + 4000).ok).toBe(true)
})

test('apakahNomorBot mendeteksi nomor bot dari config maupun socket user', () => {
  const config = { botNumbers: new Set(['+6289686089691']) } as AppConfig
  const sock = { user: { id: '6289686089691:12@s.whatsapp.net', lid: '99999@lid' } } as unknown as WASocket
  const sockLain = { user: { id: '6281999999999:1@s.whatsapp.net', lid: '88888@lid' } } as unknown as WASocket
  expect(apakahNomorBot('+6289686089691', null, sock, config)).toBe(true)
  expect(apakahNomorBot('+6281999999999', null, sockLain, config)).toBe(true)
  expect(apakahNomorBot(null, '99999:0@lid', sock, config)).toBe(true)
  expect(apakahNomorBot('+6281234567890', '6281234567890@s.whatsapp.net', sock, config)).toBe(false)
})

test('apakahBotDipanggil hanya aktif jika benar-benar di-tag (@mention), bukan reply biasa atau panggilan teks', () => {
  const sock = { user: { id: '6289686089691:10@s.whatsapp.net', lid: '216187866746922:10@lid' } } as unknown as WASocket

  expect(
    apakahBotDipanggil(
      { jenis: 'teks', teks: 'halo bot point info dong', mentionedJid: [], quotedParticipant: null },
      sock,
    ).dipanggil,
  ).toBe(false)

  expect(
    apakahBotDipanggil(
      { jenis: 'teks', teks: 'iya siap', mentionedJid: [], quotedParticipant: '6289686089691@s.whatsapp.net' },
      sock,
    ).dipanggil,
  ).toBe(false)

  const viaMeta = apakahBotDipanggil(
    { jenis: 'teks', teks: '@216187866746922 cek data', mentionedJid: ['216187866746922@lid'], quotedParticipant: null },
    sock,
  )
  expect(viaMeta.dipanggil).toBe(true)
  expect(viaMeta.hapusTag('@216187866746922 cek data')).toBe('cek data')
})

test('tanganiPesanUpsert mengabaikan pesan grup tanpa @mention dan pesan lama sebelum bot siap', async () => {
  let terpanggil = false
  const siapMs = 1_700_000_100_000
  const deps: HandlerDeps = {
    aktif: { user: { id: '6289686089691:10@s.whatsapp.net', lid: '216187866746922:10@lid' } } as unknown as WASocket,
    state: { lidKeNomor: new Map(), grupCache: new Map() },
    config: { botNumbers: new Set(['+6289686089691']), adminNumbers: new Set(), grupJid: null } as unknown as AppConfig,
    pool: {
      query: async () => {
        terpanggil = true
        return { rowCount: 1, rows: [] }
      },
    } as unknown as PoolDb,
    aiDepsBase: {} as HandlerDeps['aiDepsBase'],
    aiDepsAktif: {} as HandlerDeps['aiDepsAktif'],
    antreanChat: new AntreanChat(),
    rateLimit: new PenjagaRateLimit(),
    siapSejakMs: siapMs,
  }

  const pesanLama = {
    key: { remoteJid: '6281234567890@s.whatsapp.net', fromMe: false, id: 'old-1' },
    messageTimestamp: Math.floor((siapMs - 60_000) / 1000),
    message: { conversation: 'halo dari kemarin' },
  } as unknown as WAMessage

  const pesanGrupTanpaTag = {
    key: { remoteJid: '120363000@g.us', participant: '6281234567890@s.whatsapp.net', fromMe: false, id: 'grp-1' },
    messageTimestamp: Math.floor((siapMs + 5_000) / 1000),
    message: { conversation: 'halo bot point, cek anggota dong' },
  } as unknown as WAMessage

  await tanganiPesanUpsert(deps, { messages: [pesanLama, pesanGrupTanpaTag], type: 'notify' })
  expect(terpanggil).toBe(false)
})
