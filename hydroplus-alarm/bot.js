const { Client, LocalAuth } = require("whatsapp-web.js");
const qrcode = require("qrcode-terminal");
const TelegramBot = require("node-telegram-bot-api");
const fs = require('fs');
const path = require('path');

// === KONFIGURASI ===
const HYDROPLUS_NUMBER = "6287780010053@c.us";
const GROUP_NAME = "Alarm Hydro";
const TELEGRAM_TOKEN = "8244905907:AAFYGFRSIwb8ViK9T5orRopgm3SIftkSiq0";
const TELEGRAM_CHAT_ID = "-1003084006441";
const TEST_MODE = true;

// Variabel status
let isBusinessHours = false;
let lastStatus = "UNKNOWN";
let targetGroup = null;
let isSendingAlarm = false;
let hiInterval = null;
let isShuttingDown = false;
let connectionRetries = 0;
const MAX_RETRIES = 5;

// === FUNGSI UNTUK MEMERIKSA DAN MEMPERBAIKI SESSION ===
function checkAndFixSession() {
  const sessionPath = path.join(__dirname, '.wwebjs_auth');
  if (fs.existsSync(sessionPath)) {
    try {
      fs.accessSync(sessionPath, fs.constants.R_OK | fs.constants.W_OK);
      console.log('✅ Session dapat diakses');
      return true;
    } catch (err) {
      console.log('❌ Session terkunci, mencoba memperbaiki...');
      try {
        fs.rmSync(sessionPath, { recursive: true, force: true });
        console.log('✅ Session lama dihapus');
        return true;
      } catch (removeErr) {
        console.error('❌ Gagal menghapus session:', removeErr.message);
        return false;
      }
    }
  }
  return true;
}

// === INIT ===
if (!checkAndFixSession()) {
  console.log('⚠️  Mohon tutup semua aplikasi yang mungkin menggunakan session WhatsApp dan coba lagi.');
  process.exit(1);
}

const client = new Client({
  authStrategy: new LocalAuth({
    clientId: "hydroplus-alarm-bot",
    dataPath: "./wwebjs_auth_fixed"
  }),
  puppeteer: {
    headless: true,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--disable-accelerated-2d-canvas',
      '--no-first-run',
      '--no-zygote',
      '--single-process',
      '--disable-gpu',
      '--disable-extensions',
      '--disable-setuid-sandbox'
    ],
    timeout: 60000
  },
  webVersionCache: {
    type: 'remote',
    remotePath: 'https://raw.githubusercontent.com/wppconnect-team/wa-version/main/html/2.2412.54.html'
  }
});

const telegramBot = new TelegramBot(TELEGRAM_TOKEN, { polling: true });

// === FUNGSI UTILITY ===
function isWithinBusinessHours() {
  if (TEST_MODE) return true;
  
  const now = new Date();
  const day = now.getDay();
  const hour = now.getHours();
  const utcHour = hour;
  return day >= 1 && day <= 5 && utcHour >= 2 && utcHour < 11;
}

function getFormattedTime() {
  return new Date().toLocaleTimeString("id-ID", {
    timeZone: "Asia/Jakarta",
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit"
  });
}

// === FUNGSI PENGIRIMAN PESAN ===
async function sendHiToHydroPlus() {
  if (!isWithinBusinessHours() && !TEST_MODE) return;
  
  try {
    const chatId = HYDROPLUS_NUMBER.includes('@c.us') 
      ? HYDROPLUS_NUMBER 
      : `${HYDROPLUS_NUMBER}@c.us`;
    
    await client.sendMessage(chatId, "Hi");
    console.log(`[${getFormattedTime()}] ✓ Mengirim "Hi" ke HydroPlus`);
    connectionRetries = 0; // Reset counter jika berhasil
  } catch (error) {
    console.error(`[${getFormattedTime()}] ❌ Gagal mengirim "Hi":`, error.message);
    
    // Handle specific protocol errors
    if (error.message.includes("Protocol error") || 
        error.message.includes("Target closed") || 
        error.message.includes("Session closed")) {
      
      connectionRetries++;
      console.log(`🔄 Mencoba reconnect (percobaan ${connectionRetries}/${MAX_RETRIES})`);
      
      if (connectionRetries >= MAX_RETRIES) {
        console.log('❌ Max retries reached. Restarting bot...');
        await gracefulShutdown();
        // Tunggu sebentar sebelum restart
        setTimeout(() => {
          console.log('🔄 Restarting bot...');
          process.exit(1); // Exit dan biarkan process manager restart
        }, 10000);
      } else {
        // Tunggu sebelum mencoba lagi (exponential backoff)
        const delay = Math.pow(2, connectionRetries) * 1000;
        console.log(`⏳ Menunggu ${delay/1000} detik sebelum mencoba lagi...`);
        
        // Hentikan sementara pengiriman pesan
        if (hiInterval) {
          clearInterval(hiInterval);
        }
        
        // Set interval baru dengan delay yang lebih panjang sementara
        hiInterval = setInterval(sendHiToHydroPlus, 60000); // 60 detik sementara
        
        // Kembali ke interval normal setelah beberapa waktu
        setTimeout(() => {
          if (hiInterval) {
            clearInterval(hiInterval);
          }
          hiInterval = setInterval(sendHiToHydroPlus, 35000); // Kembali ke 35 detik
          console.log("✅ Kembali ke interval normal (35 detik)");
        }, 300000); // 5 menit
      }
    }
  }
}

async function sendAlarm() {
  if (isSendingAlarm || isShuttingDown) return;
  isSendingAlarm = true;
  
  // Dapatkan waktu saat ini untuk setiap notifikasi
  const currentTime = getFormattedTime();
  
  const alarmMessage = `🚨 ALERT HYDROPLUS 🚨
Bot Redeem sudah ON ✅
Waktu: ${currentTime} WIB ⏰
Segera tukarkan kode unik!`;

  if (targetGroup) {
    try {
      await client.sendMessage(targetGroup.id._serialized, alarmMessage);
      console.log("📤 WA Notif terkirim pada", currentTime);
    } catch (err) {
      console.error("❌ Gagal kirim WA:", err.message);
    }
  }

  for (let i = 0; i < 3; i++) {
    try {
      await telegramBot.sendMessage(TELEGRAM_CHAT_ID, alarmMessage);
      console.log("📤 Telegram Notif terkirim pada", currentTime);
      break;
    } catch (err) {
      console.error(`❌ Gagal kirim Telegram, percobaan ${i + 1}:`, err.message);
      await new Promise(r => setTimeout(r, 2000));
    }
  }
  
  isSendingAlarm = false;
}

async function sendMultipleAlarms() {
  console.log("Mengirim 10 notifikasi alarm..."); // Ubah pesan log
  for (let i = 0; i < 10; i++) { // Ubah dari 6 menjadi 10
    if (isShuttingDown) break;
    await sendAlarm();
    if (i < 9) await new Promise(r => setTimeout(r, 5000)); // Ubah dari 5 menjadi 9
  }
  console.log("Semua notifikasi telah dikirim");
}

function startSendingHi() {
  if (hiInterval) clearInterval(hiInterval);
  
  hiInterval = setInterval(() => {
    sendHiToHydroPlus();
  }, 35000);
  
  console.log("✅ Mode pengiriman otomatis 'Hi' setiap 35 detik telah diaktifkan");
  sendHiToHydroPlus();
}

// === FUNGSI UNTUK MENGHEMATIKAN BOT DENGAN BENAR ===
async function gracefulShutdown() {
  if (isShuttingDown) return;
  isShuttingDown = true;
  
  console.log('⏹️  Menghentikan bot...');
  
  // Hentikan pengiriman "Hi"
  if (hiInterval) {
    clearInterval(hiInterval);
    hiInterval = null;
  }
  
  // Tutup koneksi WhatsApp
  try {
    await client.destroy();
    console.log('✅ Koneksi WhatsApp ditutup');
  } catch (e) {
    console.error('❌ Gagal menutup koneksi WhatsApp:', e);
  }
  
  // Hentikan bot Telegram
  try {
    await telegramBot.stopPolling();
    console.log('✅ Bot Telegram dihentikan');
  } catch (e) {
    console.error('❌ Gagal menghentikan bot Telegram:', e);
  }
  
  console.log('✅ Bot berhasil dihentikan');
}

// === EVENT HANDLERS ===
client.on("qr", (qr) => {
  console.log("Scan QR code berikut dengan WhatsApp:");
  qrcode.generate(qr, { small: true });
});

client.on("ready", async () => {
  console.log("✅ Bot Alarm sudah terhubung ke WhatsApp!");
  connectionRetries = 0; // Reset counter ketika connected
  
  if (TEST_MODE) {
    console.log("🔧 MODE TESTING: Bot akan berjalan terlepas dari jam operasional");
  }
  
  try {
    const chats = await client.getChats();
    targetGroup = chats.find(chat => chat.isGroup && chat.name === GROUP_NAME);
    
    if (!targetGroup) {
      console.log("❌ Grup WhatsApp tidak ditemukan:", GROUP_NAME);
      console.log("Grup yang tersedia:");
      chats.filter(chat => chat.isGroup).forEach(chat => {
        console.log("-", chat.name);
      });
    } else {
      console.log("✅ Grup WhatsApp ditemukan:", targetGroup.name);
    }
    
    startSendingHi();
  } catch (error) {
    console.error("❌ Error saat mendapatkan chats:", error.message);
  }
});

client.on("message", async (message) => {
  if (!message.from.includes(HYDROPLUS_NUMBER)) return;
  
  const text = message.body;
  console.log(`[${getFormattedTime()}] Balasan dari HydroPlus:`, text.substring(0, 100) + "...");
  
  if (text.includes("Yuk coba lagi dengan kode unik")) {
    if (lastStatus !== "OFF") {
      console.log("ℹ️ Status HydroPlus: OFF");
      lastStatus = "OFF";
    }
    return;
  }
  
  if (text.includes("Yuk ikuti Promo *HYDROPLUS Nonstop Miliaran")) {
    if (lastStatus !== "ON") {
      console.log("🚨 Status HydroPlus: ON - Mengirim notifikasi!");
      lastStatus = "ON";
      
      // Kirim notifikasi berulang
      await sendMultipleAlarms();
      
      // HENTIKAN BOT SETELAH BERHASIL MENDETEKSI STATUS ON
      console.log("✅ Status ON terdeteksi. Bot akan dihentikan dalam 20 detik...");
      
      // Tunggu sebentar sebelum menghentikan bot
      setTimeout(async () => {
        await gracefulShutdown();
        process.exit(0);
      }, 20000);
    }
  }
});

client.on("auth_failure", (msg) => {
  console.error('❌ Autentikasi gagal:', msg);
  process.exit(1);
});

client.on("disconnected", (reason) => {
  console.log('❌ Client terputus:', reason);
  if (hiInterval) clearInterval(hiInterval);
  connectionRetries++;
  
  if (connectionRetries >= MAX_RETRIES) {
    console.log('❌ Max retries reached. Restarting bot...');
    process.exit(1);
  } else {
    // Coba reconnect otomatis setelah delay
    const delay = Math.pow(2, connectionRetries) * 1000;
    console.log(`⏳ Mencoba reconnect dalam ${delay/1000} detik...`);
    
    setTimeout(() => {
      console.log('🔄 Mencoba reconnect...');
      client.initialize();
    }, delay);
  }
});

// Tangani error yang tidak tertangkap
process.on('uncaughtException', (error) => {
  console.error('❌ Uncaught Exception:', error);
  gracefulShutdown().then(() => process.exit(1));
});

process.on('unhandledRejection', (reason, promise) => {
  console.error('❌ Unhandled Rejection at:', promise, 'reason:', reason);
  gracefulShutdown().then(() => process.exit(1));
});

// === INISIALISASI ===
console.log("🚀 Memulai Bot Alarm HydroPlus...");
try {
  client.initialize();
} catch (error) {
  console.error("❌ Gagal menginisialisasi client:", error);
  process.exit(1);
}

// Tangani penutupan aplikasi dengan Ctrl+C
process.on('SIGINT', async () => {
  await gracefulShutdown();
  process.exit(0);
});

console.log("\n🔧 BOT AKAN BERHENTI OTOMATIS SETELAH MENDETEKSI STATUS ON");
console.log("- Pastikan TEST_MODE = true untuk testing di luar jam operasional");
console.log("- Bot akan mengirim 'Hi' ke HydroPlus setiap 35 detik");
console.log("- Bot akan mendeteksi balasan dan mengirim notifikasi jika status ON");
console.log("- Bot akan berhenti otomatis 20 detik setelah mengirim notifikasi");