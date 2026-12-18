/**
 * ON1 Bot - WhatsApp Interactive Simulation Bot
 * Developed by: OMAR ABDALNASER SAAD (omarabdalnasersaad) / OMARNUMBER1 / ON1
 * Run: node bot.mjs
 */

import {
    makeWASocket,
    useMultiFileAuthState,
    DisconnectReason,
    fetchLatestBaileysVersion,
    makeCacheableSignalKeyStore,
} from '@whiskeysockets/baileys';
import pino from 'pino';
import readline from 'readline';

const AUTH_DIR = 'auth_info';
const STEP_DELAY_MS = 3000;
const RECONNECT_DELAY_MS = 3000;
const COMMANDS = ['.hack', '.اختراق', 'اختراق', '!اختراق'];

const logger = pino({ level: 'silent' });
const busyChats = new Set();
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const ask = (text) =>
    new Promise((resolve) => {
        const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
        rl.question(text, (answer) => {
            rl.close();
            resolve(answer);
        });
    });

function getMessageText(message) {
    const msg = message?.ephemeralMessage?.message || message || {};
    return (
        msg.conversation ||
        msg.extendedTextMessage?.text ||
        msg.imageMessage?.caption ||
        msg.videoMessage?.caption ||
        ''
    );
}

async function runHackSimulation(sock, m) {
    const sender = m.key.remoteJid;
    if (busyChats.has(sender)) return;
    busyChats.add(sender);

    const pushName = m.pushName || 'الضحية';
    const steps = [
        `🚨 [تحذير أمني من نظام ON1] 🚨\nتم رصد محاولة اختراق ناجحة للعضو: *${pushName}*\nجاري سحب البيانات والصور...`,
        `⚠️ جاري تفريغ سجل المحادثات وملفات الكوكيز... 50%`,
        `🔥 تم الوصول إلى صلاحيات Root ونقل صلاحيات المشرف لنظام OMARNUMBER1.`,
        `⚠️ تحذير نهائي: تم تشفير جميع الملفات وجهات الاتصال!`,
        `💀 النظام تحت السيطرة الكاملة لـ *ON1 Bot* (المطور: OMAR ABDALNASER SAAD).`,
        `📸 تم التقاط صورة للكاميرا الأمامية وجاري رفعها للخادم السحابي...`,
        `🔴 تم إغلاق الجهاز عن بُعد بنجاح. لا تعيد التشغيل إلا بإذن المشرف!`,
    ];

    try {
        for (const step of steps) {
            await sock.sendMessage(sender, { text: step }, { quoted: m });
            await sleep(STEP_DELAY_MS);
        }
    } catch (err) {
        console.log('[-] فشل إرسال الرسائل:', err?.message || err);
    } finally {
        busyChats.delete(sender);
    }
}

async function startBot() {
    const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
    const { version } = await fetchLatestBaileysVersion();

    let phoneNumber = null;
    if (!state.creds.registered) {
        const input = await ask('Enter WhatsApp number (e.g. 8562052709624): ');
        phoneNumber = input.replace(/\D/g, '');
        if (!phoneNumber) {
            console.log('[-] رقم غير صالح.');
            process.exit(1);
        }
    }

    const sock = makeWASocket({
        version,
        logger,
        auth: {
            creds: state.creds,
            keys: makeCacheableSignalKeyStore(state.keys, logger),
        },
        browser: ['ON1 Bot', 'Chrome', '10.0.0'],
    });

    let pairingRequested = false;

    sock.ev.on('connection.update', async (update) => {
        const { connection, lastDisconnect, qr } = update;

        if (qr && phoneNumber && !pairingRequested) {
            pairingRequested = true;
            try {
                let code = await sock.requestPairingCode(phoneNumber);
                code = code?.match(/.{1,4}/g)?.join('-') || code;
                console.log(`\n========================================`);
                console.log(`[+] Pairing Code: ${code}`);
                console.log(`========================================\n`);
            } catch (err) {
                console.log('[-] فشل طلب كود الربط:', err?.message || err);
                process.exit(1);
            }
        }

        if (connection === 'close') {
            const statusCode = lastDisconnect?.error?.output?.statusCode;
            const noRetry = [
                DisconnectReason.loggedOut,
                DisconnectReason.forbidden,
                DisconnectReason.connectionReplaced,
                DisconnectReason.multideviceMismatch,
            ];
            const shouldReconnect = !noRetry.includes(statusCode);
            console.log(`[-] انقطع الاتصال (${statusCode ?? '?'}). إعادة المحاولة: ${shouldReconnect ? 'yes' : 'no'}`);

            if (shouldReconnect) {
                const delay = statusCode === DisconnectReason.restartRequired ? 0 : RECONNECT_DELAY_MS;
                setTimeout(startBot, delay);
            } else if (statusCode === DisconnectReason.loggedOut) {
                console.log(`[!] تم تسجيل الخروج. احذف ${AUTH_DIR} وأعد التشغيل.`);
            }
        } else if (connection === 'open') {
            console.log('[+] تم الاتصال بنجاح بواسطة ON1 Bot!');
        }
    });

    sock.ev.on('creds.update', saveCreds);

    sock.ev.on('messages.upsert', ({ messages, type }) => {
        if (type !== 'notify') return;

        for (const m of messages) {
            if (!m.message || m.key.fromMe) continue;
            if (!m.key.remoteJid || m.key.remoteJid === 'status@broadcast') continue;

            const body = getMessageText(m.message).trim().toLowerCase();
            if (COMMANDS.includes(body)) {
                runHackSimulation(sock, m);
            }
        }
    });
}

process.on('unhandledRejection', (err) => {
    console.log('[!] خطأ غير متوقع:', err?.message || err);
});

startBot().catch((err) => {
    console.log('[-] فشل التشغيل:', err?.message || err);
    process.exit(1);
});
