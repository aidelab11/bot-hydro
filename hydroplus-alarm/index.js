const { Client, LocalAuth } = require("whatsapp-web.js");
const qrcode = require("qrcode-terminal");
const TelegramBot = require("node-telegram-bot-api");

// === KONFIGURASI ===
// WhatsApp
const GROUP_NAME = "Alarm Hydro"; // ganti dengan nama grup WA
// Telegram
const TELEGRAM_TOKEN = "8244905907:AAFYGFRSIwb8ViK9T5orRopgm3SIftkSiq0";
const TELEGRAM_CHAT_ID = "-4942744178"; // pastikan bot sudah diundang ke grup (gunakan string untuk ID negatif)

// === INIT ===
const client = new Client({
    authStrategy: new LocalAuth(),
    puppeteer: {
        headless: true,
        args: ['--no-sandbox', '--disable-setuid-sandbox']
    }
});

// Inisialisasi Telegram Bot
const telegramBot = new TelegramBot(TELEGRAM_TOKEN, { polling: true });

// Variabel untuk menyimpan referensi grup
let targetGroup = null;

client.on("qr", (qr) => {
    console.log("Scan QR code ini pakai WhatsApp Nomor B:");
    qrcode.generate(qr, { small: true });
});

client.on("ready", async () => {
    console.log("✅ Bot Alarm sudah terhubung ke WhatsApp!");
    
    // Cari grup setelah client ready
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
});

// === HELPER ===
async function sendAlarm(now) {
    const alarmMessage = `🚨 ALERT HYDROPLUS 🚨
Bot Redeem sudah ON ✅
Waktu: ${now} WIB ⏰
Segera tukarkan kode unik!`;

    // Kirim ke WhatsApp jika grup ditemukan
    if (targetGroup) {
        try {
            await client.sendMessage(targetGroup.id._serialized, alarmMessage);
            console.log("📤 WA Notif terkirim ke grup:", now);
        } catch (err) {
            console.error("❌ Gagal kirim WA:", err.message);
        }
    } else {
        console.log("❌ Tidak dapat mengirim WA - grup tidak ditemukan");
    }

    // Kirim ke Telegram dengan retry
    let telegramSent = false;
    for (let i = 0; i < 3; i++) {
        try {
            await telegramBot.sendMessage(TELEGRAM_CHAT_ID, alarmMessage);
            console.log("📤 Telegram Notif terkirim:", now);
            telegramSent = true;
            break;
        } catch (err) {
            console.error(`❌ Gagal kirim Telegram, percobaan ${i + 1}:`, err.message);
            if (i < 2) await new Promise(r => setTimeout(r, 2000));
        }
    }
    
    if (!telegramSent) {
        console.error("❌ Semua percobaan Telegram gagal");
    }
}

// === LISTENER WA ===
client.on("message", async (message) => {
    // Abaikan pesan dari status atau broadcast
    if (message.from === 'status@broadcast') return;
    
    const text = message.body;
    console.log("Pesan diterima:", text.substring(0, 50) + "...");

    // Deteksi OFF
    if (text.includes("Yuk coba lagi dengan kode unik")) {
        console.log("ℹ️ Status HydroPlus: OFF (tidak kirim notifikasi)");
        return;
    }

    // Deteksi ON
    if (text.includes("Yuk ikuti Promo *HYDROPLUS Nonstop Miliaran")) {
        console.log("🚨 Status HydroPlus: ON (mulai kirim notifikasi)");

        // Pastikan grup sudah ditemukan
        if (!targetGroup) {
            console.log("⚠️ Mencari grup lagi...");
            const chats = await client.getChats();
            targetGroup = chats.find(chat => chat.isGroup && chat.name === GROUP_NAME);
            
            if (!targetGroup) {
                console.log("❌ Grup masih tidak ditemukan:", GROUP_NAME);
                return;
            }
        }

        // Kirim 6 notifikasi dengan jeda 5 detik
        for (let i = 0; i < 6; i++) {
            setTimeout(async () => {
                const now = new Date().toLocaleTimeString("id-ID", { 
                    timeZone: "Asia/Jakarta", 
                    hour12: false 
                });
                
                console.log(`Mengirim notifikasi ${i+1}/6...`);
                await sendAlarm(now);
            }, i * 5000);
        }
    }
});

// Handle errors
client.on("auth_failure", () => {
    console.log("❌ Autentikasi WhatsApp gagal");
});

client.on("disconnected", (reason) => {
    console.log("❌ Client WhatsApp terputus:", reason);
});

// Inisialisasi client
client.initialize();

// Handle penutupan aplikasi
process.on('SIGINT', async () => {
    console.log('⏹️  Menutup bot...');
    await client.destroy();
    process.exit(0);
});