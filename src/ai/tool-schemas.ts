export const TOOL_DEFINITIONS = [
  {
    type: 'function' as const,
    function: {
      name: 'ringkasan_anggota',
      description:
        'Mengambil ringkasan jumlah anggota komunitas POINT: total anggota tercatat, anggota aktif di grup, jumlah yang lengkap vs belum lengkap vs non-aktif, serta kekurangan per data.',
      parameters: {
        type: 'object',
        properties: {},
        required: [],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'daftar_belum_lengkap',
      description:
        'Mengambil daftar anggota aktif di grup yang datanya masih kurang beserta bagian apa saja yang masih kosong.',
      parameters: {
        type: 'object',
        properties: {
          filter: {
            type: 'string',
            enum: ['semua', 'sebagian', 'kosong_total'],
            description:
              'semua = seluruh anggota yang belum lengkap; sebagian = baru terisi sebagian; kosong_total = belum ada data sama sekali.',
          },
        },
        required: [],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'cari_anggota',
      description:
        'Mencari anggota berdasarkan nama lengkap, nama kontak, nomor WA, ID mention WhatsApp (@<angka> atau @lid), plat nomor, alamat, atau tipe/warna kendaraan.',
      parameters: {
        type: 'object',
        properties: {
          kata_kunci: {
            type: 'string',
            description: 'Kata kunci pencarian (nama, nomor HP, tag @mention/@lid, plat, alamat, atau kendaraan).',
          },
        },
        required: ['kata_kunci'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'detail_anggota',
      description: 'Melihat detail profil lengkap satu anggota berdasarkan nomor HP, tag @mention/@lid WhatsApp, atau nama.',
      parameters: {
        type: 'object',
        properties: {
          nomor_atau_nama: {
            type: 'string',
            description: 'Nomor telepon/WA, tag @mention, atau nama anggota.',
          },
        },
        required: ['nomor_atau_nama'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'riwayat_keluar_masuk',
      description: 'Melihat catatan riwayat anggota yang baru masuk atau keluar grup.',
      parameters: {
        type: 'object',
        properties: {
          limit: {
            type: 'number',
            description: 'Maksimal jumlah peristiwa yang diambil (default 15, maksimal 50).',
          },
        },
        required: [],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'simpan_data_diri',
      description:
        'Menyimpan, melengkapi, atau (khusus pengurus/admin) mengoreksi data anggota yang sudah ada. Validasi format (termasuk plat kendaraan Indonesia dan tanggal lahir) berjalan otomatis.',
      parameters: {
        type: 'object',
        properties: {
          nama_lengkap: { type: 'string', description: 'Nama lengkap anggota.' },
          tanggal_lahir: {
            type: 'string',
            description: 'Tanggal lahir, misalnya 1990-05-12 atau 12 Mei 1990.',
          },
          alamat: { type: 'string', description: 'Alamat lengkap tempat tinggal.' },
          plat: { type: 'string', description: 'Nomor plat kendaraan Indonesia yang valid, misalnya T 1590 BE.' },
          tipe_warna_unit: {
            type: 'string',
            description: 'Tipe/merk dan warna kendaraan, misalnya Honda Brio Putih.',
          },
          nomor_target: {
            type: 'string',
            description:
              'Opsional, khusus pengurus/admin untuk mengisi atau mengoreksi data anggota lain (pakai nomor HP, @mention, atau nama yang jelas).',
          },
          timpa: {
            type: 'boolean',
            description:
              'Opsional, khusus pengurus/admin: set true saat mengoreksi/memperbarui data anggota yang sebelumnya sudah terisi tapi keliru.',
          },
        },
        required: [],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'buat_link_formulir',
      description: 'Mengambil tautan formulir pendaftaran anggota resmi POINT di website.',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'daftar_pendaftar',
      description: 'Melihat daftar calon anggota yang sudah mengisi formulir pendaftaran di website.',
      parameters: {
        type: 'object',
        properties: {
          status: {
            type: 'string',
            enum: ['menunggu', 'disetujui', 'ditolak'],
            description: 'Status pendaftar (default: menunggu).',
          },
        },
        required: [],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'setujui_pendaftar',
      description:
        'KHUSUS PENGURUS/ADMIN: menyetujui pendaftar dari formulir website dan memasukkannya ke daftar anggota resmi.',
      parameters: {
        type: 'object',
        properties: {
          nomor: { type: 'string', description: 'Nomor WhatsApp pendaftar yang disetujui.' },
        },
        required: ['nomor'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'tolak_pendaftar',
      description: 'KHUSUS PENGURUS/ADMIN: menandai pendaftar dari formulir website sebagai ditolak.',
      parameters: {
        type: 'object',
        properties: {
          nomor: { type: 'string', description: 'Nomor WhatsApp pendaftar yang ditolak.' },
        },
        required: ['nomor'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'struktur_organisasi',
      description:
        'Mengambil daftar resmi struktur organisasi/pengurus komunitas POINT beserta nama, nomor WA, dan tugasnya.',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'ingatkan_di_grup',
      description:
        'KHUSUS PENGURUS/ADMIN: mengirim satu pesan pengingat santai di grup WhatsApp untuk beberapa anggota yang datanya masih kurang (dibatasi aman agar tidak spam mention).',
      parameters: {
        type: 'object',
        properties: {
          limit: {
            type: 'number',
            description: 'Maksimal jumlah anggota yang diingatkan kali ini (default 3, maksimal 5 agar aman).',
          },
          filter: {
            type: 'string',
            enum: ['semua', 'sebagian', 'kosong_total'],
            description: 'Filter anggota kurang data: semua, sebagian, atau kosong_total.',
          },
        },
        required: [],
      },
    },
  },
]
