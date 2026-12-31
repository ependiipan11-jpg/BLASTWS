const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const QRCode = require('qrcode');
const pino = require('pino');

const app = express();
const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'blastws-lite-secret-key-2026';

// Directories
const DATA_DIR = path.join(__dirname, 'data');
const AUTH_DIR = path.join(__dirname, 'auth_info');
const UPLOAD_DIR = path.join(__dirname, 'uploads');
const PUBLIC_DIR = path.join(__dirname, 'public');

[DATA_DIR, AUTH_DIR, UPLOAD_DIR, PUBLIC_DIR].forEach((dir) => {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
});

const DB_FILE = path.join(DATA_DIR, 'db.json');

// Default Database State
function getDefaultDB() {
  return {
    admin: {
      username: 'admin',
      passwordHash: bcrypt.hashSync('blastws123', 10),
    },
    settings: {
      brandName: 'BLASTWS',
      tagline: 'TECHNOLOGY & CONNECTIVITY DIGITAL SOLUTION',
      rpPerSuccess: 500,
      blastDelaySec: 10,
      sendMode: 'safe', // 'safe' | 'button'
      telegramAdmin: 'https://t.me/Vanzgood',
      telegramAdminLabel: '@Vanzgood',
      telegramChannel: 'https://t.me/blastws7',
      telegramChannelLabel: 't.me/blastws7',
      logoUrl: '/logo.svg',
    },
    sessions: [],
    campaigns: [
      {
        id: 1,
        name: 'GASKU',
        messageTemplate:
          '⛔️ HADIAH HARIAN\n\nJangan lewatkan kesempatan mendapatkan bonus setiap hari! 🪙\n💰 Login setiap hari dan login kembali ke akun lama kamu untuk menikmati hadiah harian hingga 28X kesempatan!\n\n✨ Semakin rajin check-in, semakin besar hadiah yang bisa kamu kumpulkan!\n\n📌 Yuk, mulai check-in hari ini!\nJangan sampai hadiah harianmu terlewat!\n🍀 Login sekarang dan klaim hadiahmu! ⚡️',
        mediaUrl: '',
        linkText: 'DAFTAR VVIP',
        linkUrl: 'https://cutt.ly/JylI7N9E',
        active: true,
        createdAt: new Date().toISOString(),
      },
    ],
    targets: [],
  };
}

let db = getDefaultDB();
if (fs.existsSync(DB_FILE)) {
  try {
    const parsed = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
    db = { ...getDefaultDB(), ...parsed, settings: { ...getDefaultDB().settings, ...(parsed.settings || {}) } };
  } catch (e) {
    console.error('[DB] Gagal membaca db.json, menggunakan default:', e.message);
  }
}

let saveTimer = null;
function saveDB(immediate = false) {
  const writeNow = () => {
    try {
      const tmp = DB_FILE + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(db, null, 2), 'utf8');
      fs.renameSync(tmp, DB_FILE);
    } catch (e) {
      console.error('[DB] Error simpan:', e.message);
    }
  };
  if (immediate) {
    if (saveTimer) clearTimeout(saveTimer);
    writeNow();
    return;
  }
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(writeNow, 300);
}

// Check if user already uploaded logo.jpeg
if (fs.existsSync(path.join(PUBLIC_DIR, 'logo.jpeg'))) {
  db.settings.logoUrl = '/logo.jpeg';
}
saveDB(true);

// Middleware
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));
app.use('/uploads', express.static(UPLOAD_DIR));
app.use(express.static(PUBLIC_DIR));

// Multer setup
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOAD_DIR),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname) || '.jpg';
    cb(null, `${Date.now()}-${Math.round(Math.random() * 1e6)}${ext}`);
  },
});
const upload = multer({ storage, limits: { fileSize: 10 * 1024 * 1024 } });

const logoStorage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, PUBLIC_DIR),
  filename: (req, file, cb) => cb(null, 'logo.jpeg'),
});
const uploadLogo = multer({ storage: logoStorage, limits: { fileSize: 5 * 1024 * 1024 } });

// Auth Middleware
function authMiddleware(req, res, next) {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Unauthorized' });
  try {
    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch (e) {
    return res.status(401).json({ error: 'Sesi berakhir, silakan login ulang' });
  }
}

// Baileys Runtime Store
const activeSockets = new Map(); // sessionId -> { sock, qr, pairingCode }
let isBlasting = false;
let blastLoopTimer = null;

// Real Phone Resolver (Fixes @lid code issue)
async function resolveRealPhone(sessionId, sock) {
  const sessionDir = path.join(AUTH_DIR, `session_${sessionId}`);
  try {
    if (fs.existsSync(sessionDir)) {
      const revFiles = fs
        .readdirSync(sessionDir)
        .filter((f) => f.startsWith('lid-mapping-') && f.endsWith('_reverse.json'));
      for (const rf of revFiles) {
        const val = JSON.parse(fs.readFileSync(path.join(sessionDir, rf), 'utf8'));
        const d = String(val || '').replace(/\D/g, '');
        if (d.length >= 10 && d.length <= 15) return d;
      }
    }
  } catch (e) {}

  let raw = sock?.user?.phoneNumber || sock?.authState?.creds?.me?.phoneNumber || '';
  if (!raw && sock?.user?.id && String(sock.user.id).includes('@lid') && sock?.signalRepository?.lidMapping?.getPNForLID) {
    try {
      raw = (await sock.signalRepository.lidMapping.getPNForLID(sock.user.id)) || '';
    } catch (e) {}
  }
  if (!raw) {
    try {
      const credsPath = path.join(sessionDir, 'creds.json');
      if (fs.existsSync(credsPath)) {
        const credsData = JSON.parse(fs.readFileSync(credsPath, 'utf8'));
        raw =
          credsData?.me?.phoneNumber ||
          (!String(credsData?.me?.id || '').includes('@lid') ? credsData?.me?.id : '') ||
          '';
      }
    } catch (e) {}
  }
  if (!raw && sock?.user?.id && !String(sock.user.id).includes('@lid')) {
    raw = sock.user.id;
  }
  const digits = String(raw).split(':')[0].split('@')[0].replace(/\D/g, '');
  return digits || null;
}

async function startWaSession(sessionId, pairingPhone = null) {
  const sessionRecord = db.sessions.find((s) => s.id === sessionId);
  if (!sessionRecord) return;

  // Close existing socket if any
  if (activeSockets.has(sessionId)) {
    try {
      activeSockets.get(sessionId).sock?.end?.();
    } catch (e) {}
    activeSockets.delete(sessionId);
  }

  const baileys = await import('@whiskeysockets/baileys');
  const {
    default: makeWASocket,
    useMultiFileAuthState,
    DisconnectReason,
    fetchLatestBaileysVersion,
    Browsers,
  } = baileys;

  const sessionDir = path.join(AUTH_DIR, `session_${sessionId}`);
  if (!fs.existsSync(sessionDir)) fs.mkdirSync(sessionDir, { recursive: true });

  const { state, saveCreds } = await useMultiFileAuthState(sessionDir);
  const { version } = await fetchLatestBaileysVersion();

  const sock = makeWASocket({
    version,
    logger: pino({ level: 'silent' }),
    printQRInTerminal: false,
    auth: state,
    browser: Browsers.ubuntu('Chrome'),
    syncFullHistory: false,
    markOnlineOnConnect: true,
  });

  const runtime = { sock, qr: null, pairingCode: null };
  activeSockets.set(sessionId, runtime);

  sessionRecord.status = pairingPhone ? 'PAIRING' : 'CONNECTING';
  saveDB();

  // Request Pairing Code if phone provided and not registered
  if (pairingPhone && !sock.authState.creds.registered) {
    setTimeout(async () => {
      try {
        const cleanNum = pairingPhone.replace(/\D/g, '');
        const code = await sock.requestPairingCode(cleanNum);
        runtime.pairingCode = code;
        sessionRecord.status = 'PAIRING_READY';
        sessionRecord.pairingCode = code;
        saveDB();
      } catch (err) {
        console.error(`[WA-${sessionId}] Gagal request pairing code:`, err.message);
        sessionRecord.status = 'DISCONNECTED';
        saveDB();
      }
    }, 2500);
  }

  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('connection.update', async (update) => {
    const { connection, lastDisconnect, qr } = update;

    if (qr && !pairingPhone) {
      try {
        runtime.qr = await QRCode.toDataURL(qr);
        sessionRecord.status = 'QR_READY';
        saveDB();
      } catch (e) {}
    }

    if (connection === 'open') {
      runtime.qr = null;
      runtime.pairingCode = null;
      sessionRecord.pairingCode = null;
      sessionRecord.status = 'CONNECTED';
      const realPhone = await resolveRealPhone(sessionId, sock);
      if (realPhone) {
        sessionRecord.phone = realPhone;
      }
      saveDB(true);
      console.log(`[WA-${sessionId}] CONNECTED -> ${sessionRecord.phone || 'Unknown'}`);
    }

    if (connection === 'close') {
      const statusCode = lastDisconnect?.error?.output?.statusCode;
      const shouldReconnect = statusCode !== DisconnectReason.loggedOut;
      runtime.qr = null;

      if (!shouldReconnect) {
        console.log(`[WA-${sessionId}] Logged Out (401). Membersihkan sesi.`);
        sessionRecord.status = 'LOGGED_OUT';
        activeSockets.delete(sessionId);
        try {
          fs.rmSync(sessionDir, { recursive: true, force: true });
        } catch (e) {}
        saveDB(true);
      } else {
        sessionRecord.status = 'RECONNECTING';
        saveDB();
        setTimeout(() => {
          if (db.sessions.some((s) => s.id === sessionId)) {
            startWaSession(sessionId);
          }
        }, 4000);
      }
    }
  });
}

// Normalize Indonesian phone numbers to 628xxx
function normalizePhone(raw) {
  let d = String(raw || '').replace(/\D/g, '');
  if (!d) return '';
  if (d.startsWith('08')) d = '62' + d.slice(1);
  else if (d.startsWith('8')) d = '62' + d;
  return d;
}

// Send single WhatsApp message
async function sendCampaignMessage(sessionRecord, target) {
  const runtime = activeSockets.get(sessionRecord.id);
  if (!runtime || !runtime.sock || sessionRecord.status !== 'CONNECTED') {
    throw new Error('Perangkat tidak terhubung');
  }

  const campaign = db.campaigns.find((c) => c.active) || db.campaigns[0];
  if (!campaign) throw new Error('Tidak ada kampanye aktif');

  const cleanPhone = normalizePhone(target.phone);
  const jid = `${cleanPhone}@s.whatsapp.net`;

  const greetings = ['Kak', 'Bunda', 'Bosku', 'Gan', 'Sis'];
  const randomName = greetings[Math.floor(Math.random() * greetings.length)];
  const zwsp = '\u200B'.repeat(Math.floor(Math.random() * 4) + 1);

  const finalTemplate =
    campaign.messageTemplate
      .replace(/\{\{name\}\}|\{name\}/gi, randomName)
      .replace(/\{\{phone\}\}|\{phone\}/gi, cleanPhone) +
    ' '.repeat(Math.floor(Math.random() * 3)) +
    zwsp;

  let imageBuffer = null;
  if (campaign.mediaUrl) {
    const imgPath = path.join(__dirname, campaign.mediaUrl.replace(/^\//, ''));
    if (fs.existsSync(imgPath)) {
      imageBuffer = fs.readFileSync(imgPath);
    }
  }

  if (db.settings.sendMode === 'button' && campaign.linkText && campaign.linkUrl) {
    const baileys = await import('@whiskeysockets/baileys');
    const { generateWAMessageFromContent, proto, generateWAMessage, jidNormalizedUser } = baileys;
    const myJid = jidNormalizedUser ? jidNormalizedUser(runtime.sock.user.id) : runtime.sock.user.id;

    let uploadedMedia = null;
    if (imageBuffer) {
      const mediaMsg = await generateWAMessage(
        jid,
        { image: imageBuffer, mimetype: 'image/jpeg' },
        { userJid: myJid, upload: runtime.sock.waUploadToServer }
      );
      if (mediaMsg?.message?.imageMessage) {
        uploadedMedia = { imageMessage: mediaMsg.message.imageMessage };
      }
    }

    const interactiveMessageObj = {
      header: {
        hasMediaAttachment: !!uploadedMedia,
        ...(uploadedMedia ? { imageMessage: uploadedMedia.imageMessage } : {}),
      },
      body: { text: finalTemplate },
      footer: { text: 'INFO PENTING' },
      nativeFlowMessage: {
        buttons: [
          {
            name: 'cta_url',
            buttonParamsJson: JSON.stringify({
              display_text: campaign.linkText,
              url: campaign.linkUrl,
              merchant_url: campaign.linkUrl,
            }),
          },
        ],
      },
    };

    const msg = generateWAMessageFromContent(
      jid,
      {
        viewOnceMessage: {
          message: {
            messageContextInfo: { deviceListMetadataVersion: 2 },
            interactiveMessage: proto.Message.InteractiveMessage.create(interactiveMessageObj),
          },
        },
      },
      { userJid: myJid }
    );

    await runtime.sock.relayMessage(jid, msg.message, {
      messageId: msg.key.id,
      additionalNodes: [
        {
          tag: 'biz',
          attrs: {},
          content: [
            {
              tag: 'interactive',
              attrs: { type: 'native_flow', v: '1' },
              content: [{ tag: 'native_flow', attrs: { name: 'mixed', v: '9' } }],
            },
          ],
        },
      ],
    });
  } else {
    let textToSend = finalTemplate;
    if (campaign.linkText && campaign.linkUrl) {
      textToSend += `\n\n👉 *${campaign.linkText}:*\n${campaign.linkUrl}`;
    }
    const msgContent = imageBuffer ? { image: imageBuffer, caption: textToSend } : { text: textToSend };
    await runtime.sock.sendMessage(jid, msgContent);
  }
}

// Blast Worker Loop
let rrIndex = 0;
async function runBlastTick() {
  if (!isBlasting) return;

  const connectedSessions = db.sessions.filter((s) => s.status === 'CONNECTED' && activeSockets.has(s.id));
  if (connectedSessions.length === 0) {
    isBlasting = false;
    return;
  }

  const nextTarget = db.targets.find((t) => t.status === 'PENDING');
  if (!nextTarget) {
    isBlasting = false;
    saveDB(true);
    return;
  }

  const sender = connectedSessions[rrIndex % connectedSessions.length];
  rrIndex++;

  nextTarget.status = 'PROCESSING';
  saveDB();

  try {
    await sendCampaignMessage(sender, nextTarget);
    nextTarget.status = 'SUKSES';
    nextTarget.senderPhone = sender.phone || `Device #${sender.id}`;
    nextTarget.updatedAt = new Date().toISOString();

    sender.successCount = (sender.successCount || 0) + 1;
    sender.earnedRp = (sender.earnedRp || 0) + Number(db.settings.rpPerSuccess || 500);
    saveDB(true);
  } catch (err) {
    console.error(`[BLAST] Gagal kirim ke ${nextTarget.phone}:`, err.message);
    nextTarget.status = 'GAGAL';
    nextTarget.failReason = err.message;
    nextTarget.updatedAt = new Date().toISOString();
    sender.failCount = (sender.failCount || 0) + 1;
    saveDB(true);
  }

  if (isBlasting) {
    const baseMs = Math.max(3, Number(db.settings.blastDelaySec || 10)) * 1000;
    const jitter = Math.floor(Math.random() * 1500);
    blastLoopTimer = setTimeout(runBlastTick, baseMs + jitter);
  }
}

// ==================== API ROUTES ====================

// Public Branding Info (for Login & Floating CS)
app.get('/api/public-config', (req, res) => {
  res.json({
    brandName: db.settings.brandName,
    tagline: db.settings.tagline,
    logoUrl: db.settings.logoUrl,
    telegramAdmin: db.settings.telegramAdmin,
    telegramAdminLabel: db.settings.telegramAdminLabel,
    telegramChannel: db.settings.telegramChannel,
    telegramChannelLabel: db.settings.telegramChannelLabel,
  });
});

// Login
app.post('/api/login', (req, res) => {
  const { username, password } = req.body || {};
  if (username === db.admin.username && bcrypt.compareSync(String(password || ''), db.admin.passwordHash)) {
    const token = jwt.sign({ username }, JWT_SECRET, { expiresIn: '7d' });
    return res.json({ token });
  }
  return res.status(401).json({ error: 'Username atau password salah!' });
});

// Dashboard Overview
app.get('/api/overview', authMiddleware, (req, res) => {
  const sessionsWithRuntime = db.sessions.map((s) => {
    const rt = activeSockets.get(s.id);
    return {
      ...s,
      qr: rt?.qr || null,
      pairingCode: rt?.pairingCode || s.pairingCode || null,
    };
  });

  const stats = {
    pending: db.targets.filter((t) => t.status === 'PENDING' || t.status === 'PROCESSING').length,
    sukses: db.targets.filter((t) => t.status === 'SUKSES').length,
    gagal: db.targets.filter((t) => t.status === 'GAGAL').length,
    totalRp: db.sessions.reduce((acc, s) => acc + (s.earnedRp || 0), 0),
    isBlasting,
  };

  res.json({
    settings: db.settings,
    sessions: sessionsWithRuntime,
    campaigns: db.campaigns,
    targets: db.targets.slice(-100).reverse(),
    stats,
  });
});

// Add Session (QR or Pairing)
app.post('/api/sessions', authMiddleware, async (req, res) => {
  const { phone } = req.body || {};
  const newId = db.sessions.length > 0 ? Math.max(...db.sessions.map((s) => s.id)) + 1 : 1;
  const cleanPhone = phone ? normalizePhone(phone) : '';

  const newSession = {
    id: newId,
    phone: cleanPhone || '',
    status: cleanPhone ? 'PAIRING' : 'CONNECTING',
    successCount: 0,
    failCount: 0,
    earnedRp: 0,
    createdAt: new Date().toISOString(),
  };

  db.sessions.push(newSession);
  saveDB(true);

  await startWaSession(newId, cleanPhone || null);
  res.json({ session: newSession });
});

// Reconnect Session
app.post('/api/sessions/:id/reconnect', authMiddleware, async (req, res) => {
  const id = Number(req.params.id);
  const s = db.sessions.find((item) => item.id === id);
  if (!s) return res.status(404).json({ error: 'Sesi tidak ditemukan' });
  await startWaSession(id);
  res.json({ ok: true });
});

// Delete Session
app.delete('/api/sessions/:id', authMiddleware, (req, res) => {
  const id = Number(req.params.id);
  if (activeSockets.has(id)) {
    try {
      activeSockets.get(id).sock?.logout?.();
      activeSockets.get(id).sock?.end?.();
    } catch (e) {}
    activeSockets.delete(id);
  }
  const sessionDir = path.join(AUTH_DIR, `session_${id}`);
  try {
    fs.rmSync(sessionDir, { recursive: true, force: true });
  } catch (e) {}

  db.sessions = db.sessions.filter((s) => s.id !== id);
  saveDB(true);
  res.json({ ok: true });
});

// Create Campaign
app.post('/api/campaigns', authMiddleware, upload.single('media'), (req, res) => {
  const { name, messageTemplate, linkText, linkUrl } = req.body || {};
  if (!messageTemplate) return res.status(400).json({ error: 'Isi pesan wajib diisi' });

  db.campaigns.forEach((c) => (c.active = false));
  const newId = db.campaigns.length > 0 ? Math.max(...db.campaigns.map((c) => c.id)) + 1 : 1;

  const campaign = {
    id: newId,
    name: name || `Kampanye #${newId}`,
    messageTemplate,
    mediaUrl: req.file ? `/uploads/${req.file.filename}` : '',
    linkText: linkText || '',
    linkUrl: linkUrl || '',
    active: true,
    createdAt: new Date().toISOString(),
  };

  db.campaigns.push(campaign);
  saveDB(true);
  res.json({ campaign });
});

// Activate Campaign
app.post('/api/campaigns/:id/activate', authMiddleware, (req, res) => {
  const id = Number(req.params.id);
  db.campaigns.forEach((c) => (c.active = c.id === id));
  saveDB(true);
  res.json({ ok: true });
});

// Delete Campaign
app.delete('/api/campaigns/:id', authMiddleware, (req, res) => {
  const id = Number(req.params.id);
  db.campaigns = db.campaigns.filter((c) => c.id !== id);
  if (db.campaigns.length > 0 && !db.campaigns.some((c) => c.active)) {
    db.campaigns[0].active = true;
  }
  saveDB(true);
  res.json({ ok: true });
});

// Import Targets
app.post('/api/targets/import', authMiddleware, (req, res) => {
  const { rawNumbers } = req.body || {};
  const lines = String(rawNumbers || '')
    .split(/[\r\n,;\s]+/)
    .map(normalizePhone)
    .filter((n) => n.length >= 10 && n.length <= 15);

  const unique = [...new Set(lines)];
  let nextId = db.targets.length > 0 ? Math.max(...db.targets.map((t) => t.id)) + 1 : 1;

  unique.forEach((phone) => {
    db.targets.push({
      id: nextId++,
      phone,
      status: 'PENDING',
      createdAt: new Date().toISOString(),
    });
  });

  saveDB(true);
  res.json({ added: unique.length });
});

// Clear Targets
app.post('/api/targets/clear', authMiddleware, (req, res) => {
  const { scope } = req.body || {};
  if (scope === 'pending') {
    db.targets = db.targets.filter((t) => t.status !== 'PENDING');
  } else {
    db.targets = [];
  }
  saveDB(true);
  res.json({ ok: true });
});

// Start / Stop Blast
app.post('/api/blast/start', authMiddleware, (req, res) => {
  const { delaySec, sendMode } = req.body || {};
  if (delaySec) db.settings.blastDelaySec = Math.max(3, Number(delaySec));
  if (sendMode) db.settings.sendMode = sendMode;
  saveDB(true);

  const hasConnected = db.sessions.some((s) => s.status === 'CONNECTED' && activeSockets.has(s.id));
  if (!hasConnected) {
    return res.status(400).json({ error: 'Belum ada perangkat WhatsApp yang CONNECTED!' });
  }
  const hasPending = db.targets.some((t) => t.status === 'PENDING');
  if (!hasPending) {
    return res.status(400).json({ error: 'Stok nomor target PENDING kosong!' });
  }

  if (!isBlasting) {
    isBlasting = true;
    runBlastTick();
  }
  res.json({ isBlasting: true });
});

app.post('/api/blast/stop', authMiddleware, (req, res) => {
  isBlasting = false;
  if (blastLoopTimer) clearTimeout(blastLoopTimer);
  res.json({ isBlasting: false });
});

// Update Settings & Password
app.post('/api/settings', authMiddleware, (req, res) => {
  const {
    brandName,
    tagline,
    rpPerSuccess,
    blastDelaySec,
    sendMode,
    telegramAdmin,
    telegramAdminLabel,
    telegramChannel,
    telegramChannelLabel,
    newPassword,
  } = req.body || {};

  if (brandName) db.settings.brandName = brandName;
  if (tagline) db.settings.tagline = tagline;
  if (rpPerSuccess !== undefined) db.settings.rpPerSuccess = Number(rpPerSuccess);
  if (blastDelaySec !== undefined) db.settings.blastDelaySec = Math.max(3, Number(blastDelaySec));
  if (sendMode) db.settings.sendMode = sendMode;
  if (telegramAdmin) db.settings.telegramAdmin = telegramAdmin;
  if (telegramAdminLabel) db.settings.telegramAdminLabel = telegramAdminLabel;
  if (telegramChannel) db.settings.telegramChannel = telegramChannel;
  if (telegramChannelLabel) db.settings.telegramChannelLabel = telegramChannelLabel;

  if (newPassword && String(newPassword).trim().length >= 4) {
    db.admin.passwordHash = bcrypt.hashSync(String(newPassword).trim(), 10);
  }

  saveDB(true);
  res.json({ ok: true, settings: db.settings });
});

// Upload Logo
app.post('/api/upload-logo', authMiddleware, uploadLogo.single('logo'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'File logo tidak ditemukan' });
  db.settings.logoUrl = `/logo.jpeg?v=${Date.now()}`;
  saveDB(true);
  res.json({ ok: true, logoUrl: db.settings.logoUrl });
});

// Auto-restore existing sessions on boot
async function bootExistingSessions() {
  for (const s of db.sessions) {
    const sessionDir = path.join(AUTH_DIR, `session_${s.id}`);
    if (fs.existsSync(path.join(sessionDir, 'creds.json'))) {
      console.log(`[BOOT] Memulihkan sesi #${s.id} (${s.phone || 'connecting'})...`);
      await startWaSession(s.id);
    } else {
      s.status = 'DISCONNECTED';
    }
  }
  saveDB(true);
}

app.listen(PORT, () => {
  console.log(`=============================================`);
  console.log(`  BLASTWS LITE SERVER ONLINE ON PORT ${PORT}`);
  console.log(`=============================================`);
  bootExistingSessions();
});
