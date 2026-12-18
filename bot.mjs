/**
 * ╔════════════════════════════════════╗
 * ║  💀🔥 ON1 BOT v7.0 ULTIMATE 🔥💀  ║
 * ║  ⚡ OMAR ABDALNASER SAAD ⚡       ║
 * ║  👑 ON1 | OMARNUMBER1 | omarabdalnasersaad ║
 * ╚════════════════════════════════════╝
 */

import makeWASocket, {
    useMultiFileAuthState,
    DisconnectReason,
    fetchLatestBaileysVersion,
    makeCacheableSignalKeyStore,
    downloadMediaMessage,
} from '@whiskeysockets/baileys';
import pino from 'pino';
import readline from 'readline';
import fs from 'fs';

// ═════════════ الإعدادات ═════════════
const CONFIG = {
    botName: 'ON1 BOT',
    version: '7.0 ULTIMATE',
    owners: ['8562052709624'],
    authDir: 'auth_info',
    settingsFile: 'settings.json',
    pointsFile: 'points.json',
    prefix: '.',
    stepDelay: 2500,
    reconnectDelay: 3000,
    cacheLimit: 1500,
    metaTTL: 60000,
};

const DEV = {
    ar: 'عمر عبد الناصر سعد',
    en: 'OMAR ABDALNASER SAAD',
    user: 'omarabdalnasersaad',
    nick: 'OMARNUMBER1',
    short: 'ON1',
    number: '8562052709624',
};

// ═════════════ الحالة ═════════════
const logger = pino({ level: 'silent' });
const busyChats = new Set();
const sentIds = new Set();
const msgCache = new Map();
const flood = new Map();
const floodWarn = new Map();
const botDeleted = new Set();
const metaCache = new Map();
const activeGames = new Map();
const stats = { start: Date.now(), msgs: 0, cmds: 0, sent: 0 };

let settings = {
    welcome: {}, goodbye: {}, antilink: {}, antiflood: {},
    antidelete: {}, antivo: {}, anticall: false, autoread: false,
};
try {
    if (fs.existsSync(CONFIG.settingsFile)) {
        settings = { ...settings, ...JSON.parse(fs.readFileSync(CONFIG.settingsFile, 'utf8')) };
    }
} catch (e) { console.log('[!] settings:', e?.message); }

let points = {};
try {
    if (fs.existsSync(CONFIG.pointsFile)) points = JSON.parse(fs.readFileSync(CONFIG.pointsFile, 'utf8'));
} catch (e) { console.log('[!] points:', e?.message); }

const saveSettings = () => { try { fs.writeFileSync(CONFIG.settingsFile, JSON.stringify(settings, null, 2)); } catch {} };
const savePoints = () => { try { fs.writeFileSync(CONFIG.pointsFile, JSON.stringify(points)); } catch {} };
const addPoints = (ph, n) => { points[ph] = (points[ph] || 0) + n; savePoints(); };
const getPoints = (ph) => points[ph] || 0;

// ═════════════ أدوات ═════════════
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const ask = (t) => new Promise(res => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(t, a => { rl.close(); res(a); });
});

function unwrap(m) {
    if (!m) return {};
    if (m.ephemeralMessage?.message) return unwrap(m.ephemeralMessage.message);
    if (m.viewOnceMessage?.message) return unwrap(m.viewOnceMessage.message);
    if (m.viewOnceMessageV2?.message) return unwrap(m.viewOnceMessageV2.message);
    if (m.viewOnceMessageV2Extension?.message) return unwrap(m.viewOnceMessageV2Extension.message);
    if (m.documentWithCaptionMessage?.message) return unwrap(m.documentWithCaptionMessage.message);
    if (m.deviceSentMessage?.message) return unwrap(m.deviceSentMessage.message);
    if (m.editedMessage?.message) return unwrap(m.editedMessage.message);
    return m;
}
function getText(m) {
    const x = unwrap(m);
    return (x.conversation || x.extendedTextMessage?.text || x.imageMessage?.caption ||
            x.videoMessage?.caption || x.documentMessage?.caption || '').trim();
}
function getCtx(m) {
    const x = unwrap(m);
    return x.extendedTextMessage?.contextInfo || x.imageMessage?.contextInfo ||
           x.videoMessage?.contextInfo || x.documentMessage?.contextInfo || {};
}
const cleanJid = (j) => { if (!j) return ''; const [u, s] = j.split('@'); return s ? `${u.split(':')[0]}@${s}` : j; };
const phoneOf = (j) => (!j ? '' : j.split('@')[0].split(':')[0].replace(/\D/g, ''));

function findPart(meta, jids) {
    const c = jids.filter(Boolean);
    if (!c.length) return null;
    const cPh = c.map(phoneOf).filter(Boolean);
    const cCl = c.map(cleanJid).filter(Boolean);
    for (const p of meta.participants || []) {
        const f = [p.id, p.lid, p.phoneNumber, p.jid].filter(Boolean);
        if (f.map(cleanJid).some(x => cCl.includes(x))) return p;
        if (f.map(phoneOf).filter(Boolean).some(x => cPh.includes(x))) return p;
    }
    return null;
}

const isAdmin = (p) => p && (p.admin === 'admin' || p.admin === 'superadmin');
const isOwner = (ph) => CONFIG.owners.includes(ph);

async function safeSend(sock, jid, content, opts = {}) {
    try {
        const r = await sock.sendMessage(jid, content, opts);
        stats.sent++;
        if (r?.key?.id) {
            sentIds.add(r.key.id);
            if (sentIds.size > 500) sentIds.delete(sentIds.keys().next().value);
        }
        return r;
    } catch (e) { console.log('[!] send:', e?.message || e); return null; }
}

async function getMeta(sock, jid) {
    const now = Date.now();
    const c = metaCache.get(jid);
    if (c && now - c.ts < CONFIG.metaTTL) return c.meta;
    try {
        const meta = await sock.groupMetadata(jid);
        metaCache.set(jid, { meta, ts: now });
        return meta;
    } catch { return null; }
}

function cacheMsg(m) {
    if (!m.key?.id) return;
    msgCache.set(m.key.id, {
        sender: m.key.participant || m.key.remoteJid,
        pushName: m.pushName || '',
        text: getText(m.message),
        fromMe: !!m.key.fromMe,
        hasMedia: !!(unwrap(m.message).imageMessage || unwrap(m.message).videoMessage || unwrap(m.message).documentMessage),
    });
    if (msgCache.size > CONFIG.cacheLimit) msgCache.delete(msgCache.keys().next().value);
}

function checkFlood(ph) {
    const now = Date.now();
    const arr = (flood.get(ph) || []).filter(t => now - t < 10000);
    arr.push(now);
    flood.set(ph, arr);
    return arr.length > 8;
}

function normalizeAns(s) {
    return String(s).toLowerCase()
        .replace(/[\u064B-\u0652\u0640]/g, '')
        .replace(/[أإآ]/g, 'ا')
        .replace(/[ىئ]/g, 'ي')
        .replace(/ة/g, 'ه')
        .replace(/[\s\-_.,!?؟؟،؛"'`]/g, '')
        .trim();
}

const LINK_RE = /(https?:\/\/|www\.|chat\.whatsapp\.com\/|t\.me\/|bit\.ly|tinyurl\.com)/i;

// ═════════════ بنوك المحتوى ═════════════
const QUIZ_BANK = [
    { q: 'ما هي عاصمة مصر؟', a: ['القاهرة', 'القاهره'] },
    { q: 'كم عدد ألوان قوس قزح؟', a: ['7', 'سبعة', 'سبعه'] },
    { q: 'ما هو أطول نهر في العالم؟', a: ['النيل'] },
    { q: 'من كتب رواية أولاد حارتنا؟', a: ['نجيب محفوظ'] },
    { q: 'كم عدد أيام السنة الميلادية؟', a: ['365'] },
    { q: 'ما هو أكبر كوكب في المجموعة الشمسية؟', a: ['المشتري'] },
    { q: 'ما هي عملة اليابان؟', a: ['الين'] },
    { q: 'كم عدد سور القرآن الكريم؟', a: ['114'] },
    { q: 'من هو الشاعر الملقب بأمير الشعراء؟', a: ['أحمد شوقي', 'احمد شوقي'] },
    { q: 'ما هو أعلى جبل في العالم؟', a: ['إيفرست', 'ايفرست', 'ايفرست'] },
    { q: 'ما هي أطول سورة في القرآن؟', a: ['البقرة', 'البقره'] },
    { q: 'في أي عام هبط الإنسان على القمر؟', a: ['1969'] },
    { q: 'ما هو الغاز الذي نتنفسه؟', a: ['الأكسجين', 'الاكسجين'] },
    { q: 'كم عدد الصلوات المفروضة في اليوم؟', a: ['5', 'خمسة', 'خمسه'] },
    { q: 'ما هي أكبر قارة في العالم؟', a: ['آسيا', 'اسيا'] },
];

const RIDDLES = [
    { q: 'شيء لو لمسته يبكي؟', a: 'البصل' },
    { q: 'أخضر في الأرض، أسود في السوق، أحمر في البيت؟', a: 'الشاي' },
    { q: 'يمشي بلا رجلين ويبكي بلا عينين؟', a: 'السحاب' },
    { q: 'له أسنان ولا يعض؟', a: 'المشط' },
    { q: 'كلما أخذت منه كبر؟', a: 'الحفرة' },
    { q: 'له عين ولا يرى؟', a: 'الإبرة', a2: 'الابرة' },
];

const TRUTHS = [
    '😈 إيه أكتر حاجة بتخاف منها؟',
    '💬 مين آخر شخص كلمته في تليفونك؟',
    '😅 إيه أسوأ موقف حصلك في المدرسة؟',
    '🔥 إيه أكتر حاجة بتندم عليها؟',
    '👀 مين في الجروب ده أكتر شخص بتحبه؟',
    '💀 إيه السر اللي مخبيته عن أهلك؟',
    '🤔 لو معاك مليون جنيه تعمل إيه؟',
];

const DARES = [
    '📸 ابعت سيلفي دلوقتي في الجروب!',
    '🎤 اعمل فويس نوت تقول فيه "أنا الأسطورة" 3 مرات!',
    '💬 ابعت لأول شخص في قايمة الشات "بحبك"!',
    '😂 قلد صوت حد في الجروب!',
    '🤳 ابعت صورة أكلك المفضل!',
    '📝 اكتب 5 أسطر عن أحلى صديق ليك!',
    '😎 قول لآخر شخص كلمته "إنت أسطورة"!',
];

const FORTUNES = [
    '🔮 النهاردة يومك! الحظ هيضحكلك من بعيد 😎',
    '⚡ خد بالك من قرار بتفكر فيه، ممكن يغير حياتك 🔥',
    '💎 فلوس جاية في الطريق، استناها 🤑',
    '🌙 اهدى شوية النهاردة، مش كل حاجة محتاجة رد فعل 😌',
    '🔥 طاقة حلوة حواليك، استغلها 💪',
    '⭐ ناس كتير بتحبك بس مش بتقول، اعرف قيمة نفسك 👑',
    '💀 خد بالك من شخص قريب منك النهاردة 👀',
];

const DUAS = [
    '🤲 اللهم إني أسألك علماً نافعاً ورزقاً طيباً وعملاً متقبلاً',
    '🤲 ربنا آتنا في الدنيا حسنة وفي الآخرة حسنة وقنا عذاب النار',
    '🤲 اللهم لا سهل إلا ما جعلته سهلاً وأنت تجعل الحزن إذا شئت سهلاً',
    '🤲 يا مقلب القلوب ثبت قلبي على دينك',
    '🤲 اللهم اكفني بحلالك عن حرامك وأغنني بفضلك عمن سواك',
];

const ADVICE = [
    '💡 اشتغل على نفسك كل يوم 1%، هتلاقي فرق بعد سنة 🌟',
    '💡 متقارنش نفسك بحد، كل واحد في طريقه 🌙',
    '💡 النجاح مش سهل، بس مستحيل على اللي بيحاول 🔥',
    '💡 اسمع أكتر مما تتكلم، هتتعلم حاجات كتير 👂',
    '💡 خد خطوة صغيرة كل يوم، هتوصل 💪',
];

const JOKES = [
    '😂 واحد سأل صاحبه: إيه رأيك في الجو؟ قاله: الجو حلو بس أنا مش من الجو 😅',
    '😂 مرة واحد اتأخر على الشغل، قال للمدير: الطريق زحمة! قاله: طيب المرة الجاية اطلع قبل ما الزحمة تبدأ! 🤣',
    '😂 في واحد اتجوز اتنين، واحدة اسمها حلوة والتانية اسمها صعبة، عاش حلو وصعب! 😂',
    '😂 واحد دخل مطعم قال للجرسون: عندكم أكل؟ قاله: لأ للأسف بنأكل برة! 😅',
    '😂 واحد قال لمراته: أنا بحبك! قالتله: طب عايز إيه؟ 😂',
];

const POETRY = [
    '📜 لا تحسبن المجد تمراً أنت آكله ** لن تبلغ المجد حتى تلعق الصبرا',
    '📜 وما نيل المطالب بالتمني ** ولكن تؤخذ الدنيا غلابا',
    '📜 إذا أنت أكرمت الكريم ملكته ** وإن أنت أكرمت اللئيم تمردا',
    '📜 على قدر أهل العزم تأتي العزائم ** وتأتي على قدر الكرام المكارم',
];

const QUOTES = [
    '💬 "النجاح مش نهائي، الفشل مش قاتل، الشجاعة هي اللي بتكمل"',
    '💬 "اللي بيعرف قيمة الوقت، يبقى عنده أغلى كنز"',
    '💬 "خليك زي النحلة، اشتغل وانت بتغني"',
    '💬 "لو مش شايف الطريق، ابقى إنت الطريق"',
];

// ═════════════ قائمة الأوامر ═════════════
const HELP = `
╔═══════════════════════════════════╗
║  💀🔥 ON1 BOT v7.0 ULTIMATE 🔥💀  ║
║  ⚡ OMAR ABDALNASER SAAD ⚡       ║
║  👑 ON1 | OMARNUMBER1        👑   ║
╚═══════════════════════════════════╝

╭─────────〔 🎮 الألعاب 〕─────────╮
┃ 🎲 .سؤال / .quiz — سؤال ثقافي
┃ 🧩 .لغز / .riddle — فزورة
┃ 🎯 .تخمين / .guess — خمن الرقم
┃ ✊ .حجرة / .rps — حجرة ورقة مقص
┃ 🎲 .نرد / .dice — رمي النرد
┃ 🪙 .عملة / .flip — رمي العملة
┃ 💬 .صراحة / .truth — صراحة
┃ 🔥 .جرأة / .dare — جرأة
┃ 🔮 .حظك / .fortune — حظك اليوم
┃ 📿 .دعاء / .dua — دعاء
┃ 💡 .نصيحة / .advice — نصيحة
┃ 😂 .نكتة / .joke — نكتة
┃ 📜 .شعر / .poetry — شعر
┃ 💬 .اقتباس / .quote — اقتباس
┃ 💎 .نقاط / .mypts — نقاطك
┃ 🏆 .ترتيب / .top — أفضل اللاعبين
╰─────────────────────────────────╯

╭─────〔 💀 اختراق 〕─────╮
┃ 💀 .hack / .اختراق
┃ ☠️ !اختراق / !hack
╰──────────────────────╯

╭─────〔 🛡️ إدارة الجروب 〕─────╮
┃ 📢 .تاك / .tagall — منشن الكل
┃ 👢 .طرد / .kick — طرد عضو
┃ 👑 .رفع / .promote — ترقية
┃ ⬇️ .تنزيل / .demote — تنزيل
┃ 🔒 .قفل / .close — قفل الجروب
┃ 🔓 .فتح / .open — فتح الجروب
┃ 🔐 .قفل-الكل / .lock
┃ 🔓 .فتح-الكل / .unlock
┃ 🗑️ .حذف / .del — حذف رسالة
┃ 🔗 .رابط / .link — رابط الدعوة
┃ ♻️ .تجديد-الرابط / .revoke
┃ 🛡️ .مشرفين / .admins
┃ 📊 .جروب / .info — معلومات الجروب
╰──────────────────────────╯

╭─────〔 🔒 الحماية 〕─────╮
┃ 👋 .ترحيب / .welcome
┃ 👋 .وداع / .goodbye
┃ 🚫 .حماية-روابط / .antilink
┃ 🚫 .حماية-سبام / .antiflood
┃ 👁️ .حماية-حذف / .antidelete
┃ 👁️ .حماية-مرة / .antivo
┃ ☎️ .حماية-اتصال / .anticall
┃ 👀 .قراءة-تلقائية / .autoread
╰─────────────────────────╯

╭─────〔 ⚙️ عامة 〕─────╮
┃ 📋 .اوامر / .help
┃ 🏓 .بنج / .ping
┃ 🕐 .وقت / .time
┃ 🆔 .معرف / .id
┃ 📊 .احصائيات / .stats
┃ ℹ️ .عن-البوت / .about
╰─────────────────────╯

╭─────〔 👑 المطور 〕─────╮
┃ 👑 .مطور / .المطور / .dev
┃ 🔥 .عمر / .omar — مدح المطور
┃ ⚡ .on1 — مدح ON1
┃ 💎 .تقييم / .rate — قيّم البوت
╰───────────────────────╯

╭─────〔 👑 المالك 〕─────╮
┃ 🔄 .اعادة / .restart
┃ 🛑 .ايقاف / .shutdown
┃ 📢 .بث / .broadcast
┃ 🚫 .حظر / .block
╰──────────────────────╯

💀 *ON1 BOT — اختراق • ألعاب • إدارة* 💀
🔥 *المطور: عمر عبد الناصر سعد* 🔥
`;

// ═════════════ الاختراق المرعب ═════════════
async function runBreach(sock, m) {
    const jid = m.key.remoteJid;
    if (busyChats.has(jid)) return;
    busyChats.add(jid);
    const name = m.pushName || 'الضحية';
    const steps = [
        `🚨💀 [تحذير أمني — ON1] 💀🚨\n\nتم رصد محاولة اختراق على جهاز: *${name}*\n⛔ بياناتك في خطر ⛔\n\n💻 جاري سحب البيانات...`,
        `⚡📡 [DATA EXTRACTION] 📡⚡\n\n🔄 سحب سجل المحادثات... 50%\n📱 سحب جهات الاتصال... 78%\n📸 سحب الصور والفيديوهات... 92%\n💾 حفظ قاعدة البيانات... 100%\n\n🔒 جاري التشفير...`,
        `🔥💀 [ROOT ACCESS GRANTED] 💀🔥\n\n✅ تم الدخول إلى نظام التشغيل\n✅ تم تجاوز جدار الحماية\n✅ تم نقل جميع الصلاحيات إلى OMARNUMBER1\n\n👑 أنت الآن تحت سيطرة ON1 👑`,
        `📸🎥 [CAMERA BREACH] 🎥📸\n\n👁️ تم التقاط صورة فورية من الكاميرا الأمامية\n🎙️ تم تسجيل 10 ثواني من المايك\n📤 جاري رفعها إلى الخادم السحابي...\n\n⚠️ لا تحاول إغلاق الجهاز ⚠️`,
        `🔐💀 [FULL LOCKDOWN] 💀🔐\n\n❌ تم قفل جميع الملفات\n❌ تم تشفير جهات الاتصال\n❌ تم تعطيل الخروج من التطبيق\n\n💀 النظام تحت السيطرة الكاملة 💀`,
        `👑💎 [CONTROL TRANSFERRED] 💎👑\n\n🌐 العقدة المركزية: ON1-SECURITY-CORE\n👤 المسيطر: OMARNUMBER1\n📛 المطور: OMAR ABDALNASER SAAD\n\n🔥 لا مفر من المصير 🔥`,
        `🔴🛑 [PROCESS COMPLETE] 🛑🔴\n\n✅ العملية تمت بنجاح\n💀 جهازك الآن ملك ON1 BOT\n\n⚠️ لا تعيد التشغيل إلا بإذن من المطور: Omar Abdalnaser Saad ⚠️`,
    ];
    try {
        for (const s of steps) { await safeSend(sock, jid, { text: s }, { quoted: m }); await sleep(CONFIG.stepDelay); }
    } finally { busyChats.delete(jid); }
}

// ═════════════ معالجة الألعاب ═════════════
async function handleGameAnswer(sock, m, jid, senderJid, senderPhone, body, game) {
    if (game.type === 'quiz' || game.type === 'riddle') {
        const norm = normalizeAns(body);
        const hit = game.answers.some(a => normalizeAns(a) === norm);
        if (hit) {
            addPoints(senderPhone, game.points);
            await safeSend(sock, jid, { text: `✅💎 إجابة صحيحة يا @${senderPhone}!\n🎁 كسبت *${game.points}* نقطة\n\n📌 الإجابة: *${game.answers[0]}*`, mentions: [senderJid] }, { quoted: m });
            clearTimeout(game.timeout);
            activeGames.delete(jid);
            return true;
        }
    } else if (game.type === 'guess') {
        const n = parseInt(body.replace(/\D/g, ''));
        if (!isNaN(n)) {
            game.tries++;
            if (n === game.number) {
                const pts = Math.max(5, 20 - game.tries);
                addPoints(senderPhone, pts);
                await safeSend(sock, jid, { text: `🎯 صح يا وحش! الرقم كان *${game.number}*\n🎁 @${senderPhone} كسب *${pts}* نقطة`, mentions: [senderJid] }, { quoted: m });
                clearTimeout(game.timeout);
                activeGames.delete(jid);
                return true;
            } else if (n < game.number) {
                await safeSend(sock, jid, { text: `📈 أكبر من ${n}`, }, { quoted: m });
                return true;
            } else {
                await safeSend(sock, jid, { text: `📉 أصغر من ${n}` }, { quoted: m });
                return true;
            }
        }
    }
    return false;
}

function startGame(sock, jid, game, timeoutMs = 60000) {
    game.timeout = setTimeout(() => {
        if (activeGames.get(jid) === game) {
            activeGames.delete(jid);
            safeSend(sock, jid, { text: '⏰ انتهى الوقت يا وحش! خلصت اللعبة.' });
        }
    }, timeoutMs);
    activeGames.set(jid, game);
}

// ═════════════ إدارة الجروب ═════════════
async function handleGroup(sock, m, jid, cmd, args) {
    const meta = await getMeta(sock, jid);
    if (!meta) { await safeSend(sock, jid, { text: '⚠️ تعذر قراءة بيانات الجروب.' }, { quoted: m }); return; }

    const senderJid = m.key.participant || m.key.participantAlt || '';
    const senderP = findPart(meta, [senderJid, m.key.participantAlt]);
    const botP = findPart(meta, [sock.user?.id, sock.user?.lid]);
    const senderIsAdmin = m.key.fromMe || isOwner(phoneOf(senderJid)) || isAdmin(senderP);
    const botIsAdmin = isAdmin(botP);

    const reqA = async () => { if (!senderIsAdmin) { await safeSend(sock, jid, { text: '⛔ للمشرفين فقط.' }, { quoted: m }); return false; } return true; };
    const reqB = async () => { if (!botIsAdmin) { await safeSend(sock, jid, { text: '⚠️ لازم أرفعني مشرف أولاً.' }, { quoted: m }); return false; } return true; };

    const ctx = getCtx(m.message);
    const mentions = ctx.mentionedJid || [];

    const findTargets = () => {
        const c = [...mentions];
        if (ctx.participant) c.push(ctx.participant);
        if (ctx.participantAlt) c.push(ctx.participantAlt);
        if (args) { const d = args.replace(/\D/g, ''); if (d.length >= 8) c.push(`${d}@s.whatsapp.net`); }
        const f = [];
        for (const x of c) { const p = findPart(meta, [x]); if (p && !f.some(y => y.id === p.id)) f.push(p); }
        return f;
    };

    if (['.تاك', '.tagall'].includes(cmd)) {
        const ps = meta.participants || [];
        const txt = `📢 *منشن للكل*\n\n` + ps.map(p => `@${phoneOf(p.id)}`).join(' ') + (args ? `\n\n💬 ${args}` : '');
        await safeSend(sock, jid, { text: txt, mentions: ps.map(p => p.id) }, { quoted: m });
        return;
    }
    if (['.جروب', '.info'].includes(cmd)) {
        const ad = (meta.participants || []).filter(isAdmin);
        const txt = `📊 *معلومات الجروب*\n\n• الاسم: ${meta.subject || '-'}\n• الأعضاء: ${meta.participants?.length || 0}\n• المشرفون: ${ad.length}\n• الوصف: ${meta.desc || 'لا يوجد'}\n• الوضع: ${meta.announce ? '🔒 مقفل' : '🔓 مفتوح'}`;
        await safeSend(sock, jid, { text: txt }, { quoted: m });
        return;
    }
    if (['.مشرفين', '.admins'].includes(cmd)) {
        const ad = (meta.participants || []).filter(isAdmin);
        const txt = `🛡️ *المشرفون (${ad.length}):*\n\n` + ad.map((p, i) => `${i + 1}. @${phoneOf(p.id)}${p.admin === 'superadmin' ? ' 👑' : ''}`).join('\n');
        await safeSend(sock, jid, { text: txt, mentions: ad.map(p => p.id) }, { quoted: m });
        return;
    }
    if (['.طرد', '.kick', '.رفع', '.promote', '.تنزيل', '.demote'].includes(cmd)) {
        if (!(await reqA()) || !(await reqB())) return;
        const t = findTargets();
        if (!t.length) { await safeSend(sock, jid, { text: '⚠️ اعمل منشن أو رد أو اكتب الرقم.' }, { quoted: m }); return; }
        const target = t[0];
        const action = ['.طرد', '.kick'].includes(cmd) ? 'remove' : ['.رفع', '.promote'].includes(cmd) ? 'promote' : 'demote';
        if (action === 'remove' && phoneOf(target.id) === phoneOf(sock.user?.id)) {
            await safeSend(sock, jid, { text: '🤖 مش هقدر أطرد نفسي!' }, { quoted: m }); return;
        }
        try {
            await sock.groupParticipantsUpdate(jid, [target.id], action);
            const msgs = { remove: `✅ طُرد @${phoneOf(target.id)}`, promote: `👑 رُفع @${phoneOf(target.id)} مشرفاً`, demote: `⬇️ نُزّل @${phoneOf(target.id)} لعضو` };
            await safeSend(sock, jid, { text: msgs[action], mentions: [target.id] }, { quoted: m });
            metaCache.delete(jid);
        } catch (e) { await safeSend(sock, jid, { text: `❌ ${e?.message || e}` }, { quoted: m }); }
        return;
    }
    if (['.قفل', '.close', '.فتح', '.open', '.قفل-الكل', '.lock', '.فتح-الكل', '.unlock'].includes(cmd)) {
        if (!(await reqA()) || !(await reqB())) return;
        const setting = ['.قفل', '.close'].includes(cmd) ? 'announcement' :
                        ['.فتح', '.open'].includes(cmd) ? 'not_announcement' :
                        ['.قفل-الكل', '.lock'].includes(cmd) ? 'locked' : 'unlocked';
        try {
            await sock.groupSettingUpdate(jid, setting);
            const map = { announcement: '🔒 قفل الجروب.', not_announcement: '🔓 فتح الجروب.', locked: '🔐 قفل المحادثة.', unlocked: '🔓 فتح المحادثة.' };
            await safeSend(sock, jid, { text: map[setting] }, { quoted: m });
            metaCache.delete(jid);
        } catch (e) { await safeSend(sock, jid, { text: `❌ ${e?.message || e}` }, { quoted: m }); }
        return;
    }
    if (['.رابط', '.link'].includes(cmd)) {
        if (!(await reqB())) return;
        try { const c = await sock.groupInviteCode(jid); await safeSend(sock, jid, { text: `🔗 https://chat.whatsapp.com/${c}` }, { quoted: m }); }
        catch (e) { await safeSend(sock, jid, { text: `❌ ${e?.message || e}` }, { quoted: m }); }
        return;
    }
    if (['.تجديد-الرابط', '.revoke'].includes(cmd)) {
        if (!(await reqA()) || !(await reqB())) return;
        try { const c = await sock.groupRevokeInvite(jid); await safeSend(sock, jid, { text: `♻️ https://chat.whatsapp.com/${c}` }, { quoted: m }); }
        catch (e) { await safeSend(sock, jid, { text: `❌ ${e?.message || e}` }, { quoted: m }); }
        return;
    }
    if (['.حذف', '.del'].includes(cmd)) {
        if (!(await reqA())) return;
        if (!ctx.stanzaId) { await safeSend(sock, jid, { text: '⚠️ اعمل رد على الرسالة.' }, { quoted: m }); return; }
        try {
            const qs = ctx.participant || '';
            await sock.sendMessage(jid, { delete: { remoteJid: jid, fromMe: phoneOf(qs) === phoneOf(sock.user?.id) || !qs, id: ctx.stanzaId, participant: qs || undefined } });
        } catch (e) { await safeSend(sock, jid, { text: `❌ ${e?.message || e}` }, { quoted: m }); }
        return;
    }

    const toggles = {
        '.ترحيب': ['welcome', 'الترحيب'], '.welcome': ['welcome', 'الترحيب'],
        '.وداع': ['goodbye', 'الوداع'], '.goodbye': ['goodbye', 'الوداع'],
        '.حماية-روابط': ['antilink', 'حظر الروابط'], '.antilink': ['antilink', 'حظر الروابط'],
        '.حماية-سبام': ['antiflood', 'حظر السبام'], '.antiflood': ['antiflood', 'حظر السبام'],
        '.حماية-حذف': ['antidelete', 'كشف المحذوف'], '.antidelete': ['antidelete', 'كشف المحذوف'],
        '.حماية-مرة': ['antivo', 'حماية الرسائل مرة واحدة'], '.antivo': ['antivo', 'حماية الرسائل مرة واحدة'],
    };
    if (toggles[cmd]) {
        if (!(await reqA())) return;
        const [k, label] = toggles[cmd];
        settings[k][jid] = !settings[k][jid];
        saveSettings();
        await safeSend(sock, jid, { text: settings[k][jid] ? `✅ ${label} مفعل.` : `🔕 ${label} معطل.` }, { quoted: m });
        return;
    }
}

// ═════════════ الأوامر العامة ═════════════
async function handleCommand(sock, m, jid, cmd, args, senderJid, senderPhone) {
    // المساعدة
    if (['.اوامر', '.help', '.قائمة'].includes(cmd)) {
        await safeSend(sock, jid, { text: HELP }, { quoted: m });
        return true;
    }
    // اختراق
    if (['.hack', '.اختراق', 'اختراق', '!اختراق', '!hack'].includes(cmd)) {
        runBreach(sock, m);
        return true;
    }
    // ألعاب
    if (['.سؤال', '.quiz'].includes(cmd)) {
        if (activeGames.has(jid)) { await safeSend(sock, jid, { text: '⚠️ فيه لعبة شغالة دلوقتي!' }, { quoted: m }); return true; }
        const q = QUIZ_BANK[Math.floor(Math.random() * QUIZ_BANK.length)];
        await safeSend(sock, jid, { text: `🎲 *سؤال ثقافي* 💎\n\n❓ ${q.q}\n\n💡 جاوب في الشات عادي!\n🎁 الجايزة: 10 نقاط\n⏰ عندك 60 ثانية` }, { quoted: m });
        startGame(sock, jid, { type: 'quiz', answers: q.a, points: 10 }, 60000);
        return true;
    }
    if (['.لغز', '.riddle'].includes(cmd)) {
        if (activeGames.has(jid)) { await safeSend(sock, jid, { text: '⚠️ فيه لعبة شغالة دلوقتي!' }, { quoted: m }); return true; }
        const r = RIDDLES[Math.floor(Math.random() * RIDDLES.length)];
        await safeSend(sock, jid, { text: `🧩 *فزورة* 💀\n\n❓ ${r.q}\n\n💡 جاوب في الشات!\n🎁 الجايزة: 15 نقطة\n⏰ عندك 60 ثانية` }, { quoted: m });
        startGame(sock, jid, { type: 'riddle', answers: r.a2 ? [r.a, r.a2] : [r.a], points: 15 }, 60000);
        return true;
    }
    if (['.تخمين', '.guess'].includes(cmd)) {
        if (activeGames.has(jid)) { await safeSend(sock, jid, { text: '⚠️ فيه لعبة شغالة دلوقتي!' }, { quoted: m }); return true; }
        const num = Math.floor(Math.random() * 100) + 1;
        await safeSend(sock, jid, { text: `🎯 *خمن الرقم* 🔥\n\n💭 فكرت في رقم من 1 إلى 100\n💡 اكتب تخمينك في الشات!\n🎁 الجايزة: 20 نقطة (تقل مع كل محاولة)\n⏰ عندك 90 ثانية` }, { quoted: m });
        startGame(sock, jid, { type: 'guess', number: num, tries: 0, points: 20 }, 90000);
        return true;
    }
    if (['.حجرة', '.rps'].includes(cmd)) {
        const opts = ['✊ حجرة', '✋ ورقة', '✌️ مقص'];
        const bot = opts[Math.floor(Math.random() * 3)];
        const player = args ? args.trim() : '';
        if (!player) { await safeSend(sock, jid, { text: '💡 اكتب: .حجرة حجرة / ورقة / مقص' }, { quoted: m }); return true; }
        let p = '';
        if (player.includes('حجر')) p = '✊ حجرة';
        else if (player.includes('ورق')) p = '✋ ورقة';
        else if (player.includes('مقص')) p = '✌️ مقص';
        else { await safeSend(sock, jid, { text: '⚠️ اختار: حجرة / ورقة / مقص' }, { quoted: m }); return true; }
        let result;
        if (p === bot) result = '🤝 تعادل!';
        else if ((p === '✊ حجرة' && bot === '✌️ مقص') || (p === '✋ ورقة' && bot === '✊ حجرة') || (p === '✌️ مقص' && bot === '✋ ورقة')) {
            result = `🏆 كسبت! كسبت 5 نقاط`;
            addPoints(senderPhone, 5);
        } else result = '💀 خسرت!';
        await safeSend(sock, jid, { text: `🎮 *حجرة ورقة مقص*\n\n👤 أنت: ${p}\n🤖 البوت: ${bot}\n\n${result}` }, { quoted: m });
        return true;
    }
    if (['.نرد', '.dice'].includes(cmd)) {
        await safeSend(sock, jid, { text: `🎲 *رمي النرد*\n\nالنتيجة: *${Math.floor(Math.random() * 6) + 1}*` }, { quoted: m });
        return true;
    }
    if (['.عملة', '.flip'].includes(cmd)) {
        await safeSend(sock, jid, { text: `🪙 *رمي العملة*\n\nالنتيجة: *${Math.random() < 0.5 ? '👑 صورة' : '📝 كتابة'}*` }, { quoted: m });
        return true;
    }
    if (['.صراحة', '.truth'].includes(cmd)) {
        await safeSend(sock, jid, { text: `💬 *صراحة* 😈\n\n${TRUTHS[Math.floor(Math.random() * TRUTHS.length)]}` }, { quoted: m });
        return true;
    }
    if (['.جرأة', '.dare'].includes(cmd)) {
        await safeSend(sock, jid, { text: `🔥 *جرأة* 💀\n\n${DARES[Math.floor(Math.random() * DARES.length)]}` }, { quoted: m });
        return true;
    }
    if (['.حظك', '.fortune'].includes(cmd)) {
        await safeSend(sock, jid, { text: FORTUNES[Math.floor(Math.random() * FORTUNES.length)] }, { quoted: m });
        return true;
    }
    if (['.دعاء', '.dua'].includes(cmd)) {
        await safeSend(sock, jid, { text: DUAS[Math.floor(Math.random() * DUAS.length)] }, { quoted: m });
        return true;
    }
    if (['.نصيحة', '.advice'].includes(cmd)) {
        await safeSend(sock, jid, { text: ADVICE[Math.floor(Math.random() * ADVICE.length)] }, { quoted: m });
        return true;
    }
    if (['.نكتة', '.joke'].includes(cmd)) {
        await safeSend(sock, jid, { text: JOKES[Math.floor(Math.random() * JOKES.length)] }, { quoted: m });
        return true;
    }
    if (['.شعر', '.poetry'].includes(cmd)) {
        await safeSend(sock, jid, { text: POETRY[Math.floor(Math.random() * POETRY.length)] }, { quoted: m });
        return true;
    }
    if (['.اقتباس', '.quote'].includes(cmd)) {
        await safeSend(sock, jid, { text: QUOTES[Math.floor(Math.random() * QUOTES.length)] }, { quoted: m });
        return true;
    }
    if (['.نقاط', '.mypts'].includes(cmd)) {
        const p = getPoints(senderPhone);
        await safeSend(sock, jid, { text: `💎 @${senderPhone} لديك *${p}* نقطة\n\n🏆 العب أكتر عشان تزود نقاطك!`, mentions: [senderJid] }, { quoted: m });
        return true;
    }
    if (['.ترتيب', '.top'].includes(cmd)) {
        const sorted = Object.entries(points).sort((a, b) => b[1] - a[1]).slice(0, 10);
        if (!sorted.length) { await safeSend(sock, jid, { text: '💎 مفيش نقاط لحد دلوقتي!' }, { quoted: m }); return true; }
        const txt = `🏆 *أفضل 10 لاعبين:*\n\n` + sorted.map(([ph, p], i) => `${i + 1}. @${ph} — ${p} 💎`).join('\n');
        await safeSend(sock, jid, { text: txt, mentions: sorted.map(([ph]) => ph + '@s.whatsapp.net') }, { quoted: m });
        return true;
    }

    // عامة
    if (['.بنج', '.ping'].includes(cmd)) {
        const t0 = Date.now();
        const msg = await safeSend(sock, jid, { text: '🏓 ...' }, { quoted: m });
        const ms = Date.now() - t0;
        if (msg?.key) {
            try { await sock.sendMessage(jid, { text: `⚡ *${ms}ms* — ON1 سريع!`, edit: msg.key }); }
            catch { await safeSend(sock, jid, { text: `⚡ *${ms}ms*` }, { quoted: m }); }
        }
        return true;
    }
    if (['.وقت', '.time'].includes(cmd)) {
        const n = new Date();
        await safeSend(sock, jid, { text: `🕐 *الوقت:* ${n.toLocaleString('ar-EG')}\n📅 ${n.toUTCString()}` }, { quoted: m });
        return true;
    }
    if (['.معرف', '.id'].includes(cmd)) {
        const cx = getCtx(m.message);
        const txt = `🆔 *المعرّفات*\n\n• الشات: \`${jid}\`\n• المرسل: \`${senderJid}\`\n• الهاتف: \`${senderPhone}\`\n• البوت: \`${sock.user?.id}\`${cx.participant ? `\n• رد على: \`${cx.participant}\`` : ''}`;
        await safeSend(sock, jid, { text: txt }, { quoted: m });
        return true;
    }
    if (['.احصائيات', '.stats'].includes(cmd)) {
        const up = Math.floor((Date.now() - stats.start) / 1000);
        const h = Math.floor(up / 3600), mn = Math.floor((up % 3600) / 60), s = up % 60;
        const txt = `📊 *إحصائيات ON1*\n\n⏱ التشغيل: ${h}h ${mn}m ${s}s\n📥 الرسائل: ${stats.msgs}\n⚙️ الأوامر: ${stats.cmds}\n📤 المرسل: ${stats.sent}\n💾 الكاش: ${msgCache.size}\n👥 جروبات مخزنة: ${metaCache.size}`;
        await safeSend(sock, jid, { text: txt }, { quoted: m });
        return true;
    }
    if (['.عن-البوت', '.about'].includes(cmd)) {
        await safeSend(sock, jid, { text: `╔══════════════════════════════╗\n║  💀🔥 ON1 BOT v7.0 🔥💀     ║\n╚══════════════════════════════╝\n\n👑 *المطور:* ${DEV.ar}\n🌐 *EN:* ${DEV.en}\n⚡ *يوزر:* ${DEV.user}\n💎 *لقب:* ${DEV.nick}\n🔥 *اختصار:* ${DEV.short}\n\n🤖 *البوت:* WhatsApp Bot\n💀 *الإصدار:* v${CONFIG.version}` }, { quoted: m });
        return true;
    }

    // المطور
    if (['.مطور', '.المطور', '.dev'].includes(cmd)) {
        const txt = `╔══════════════════════════════╗\n║  👑 *المطور الأسطورة* 👑      ║\n╚══════════════════════════════╝\n\n💀 *الاسم:* ${DEV.ar}\n🌐 *EN:* ${DEV.en}\n⚡ *يوزر:* ${DEV.user}\n👑 *لقب:* ${DEV.nick}\n🔥 *اختصار:* ${DEV.short}\n📱 *رقم:* +${DEV.number}\n\n🔥 *صانع الأساطير ومهندس البوتات* 🔥\n💀 *ON1 — نمبر ون في كل حاجة* 💀`;
        await safeSend(sock, jid, { text: txt }, { quoted: m });
        return true;
    }
    if (['.عمر', '.omar'].includes(cmd)) {
        const praises = [
            '👑💎 *عمر عبد الناصر سعد* — أسطورة الجيل الجديد! 🔥',
            '💀🔥 *OMAR ABDALNASER SAAD* — نمبر ون في البوتات! ⚡',
            '⚡👑 *ON1* — الملك الحقيقي للاختراق! 💀',
            '💎🔥 *OMARNUMBER1* — الاسم اللي يخلي الناس ترتعب! 👑',
            '💀🌑 *Omar* — مهندس الظلام وصانع الأساطير! 🔥',
        ];
        await safeSend(sock, jid, { text: praises[Math.floor(Math.random() * praises.length)] }, { quoted: m });
        return true;
    }
    if (['.on1'].includes(cmd)) {
        await safeSend(sock, jid, { text: `⚡💀 *ON1 — الاختصار الأسطوري* 💀⚡\n\n👑 المطور: ${DEV.ar}\n🌐 EN: ${DEV.en}\n🔥 ON1 | OMARNUMBER1 | omarabdalnasersaad\n\n💎 *ON1 يعني الفخامة والوحشنة* 💎` }, { quoted: m });
        return true;
    }
    if (['.تقييم', '.rate'].includes(cmd)) {
        const r = (Math.random() * 5 + 5).toFixed(1);
        const st = Math.round(r);
        const txt = `⭐ *تقييم ON1 BOT:* ${r}/10\n${'🌟'.repeat(st)}${'⚫'.repeat(10 - st)}\n\n💀 *تقييم المطور:* 100/10 👑\n🔥 *${DEV.ar}* — أسطورة!`;
        await safeSend(sock, jid, { text: txt }, { quoted: m });
        return true;
    }

    // المالك
    if (['.اعادة', '.restart'].includes(cmd)) {
        if (!isOwner(senderPhone) && !m.key.fromMe) { await safeSend(sock, jid, { text: '👑 للمالك فقط.' }, { quoted: m }); return true; }
        await safeSend(sock, jid, { text: '🔄 جاري إعادة التشغيل...' }, { quoted: m });
        await sleep(1500); process.exit(0);
    }
    if (['.ايقاف', '.shutdown'].includes(cmd)) {
        if (!isOwner(senderPhone) && !m.key.fromMe) { await safeSend(sock, jid, { text: '👑 للمالك فقط.' }, { quoted: m }); return true; }
        await safeSend(sock, jid, { text: '🛑 إيقاف كامل...' }, { quoted: m });
        await sleep(1000); process.exit(0);
    }
    if (['.بث', '.broadcast'].includes(cmd)) {
        if (!isOwner(senderPhone) && !m.key.fromMe) { await safeSend(sock, jid, { text: '👑 للمالك فقط.' }, { quoted: m }); return true; }
        if (!args) { await safeSend(sock, jid, { text: '⚠️ اكتب نص الرسالة.' }, { quoted: m }); return true; }
        try {
            const groups = await sock.groupFetchAllParticipating();
            let n = 0;
            for (const gid in groups) { await safeSend(sock, gid, { text: `📢 *بث رسمي من ON1:*\n\n${args}` }); n++; await sleep(1000); }
            await safeSend(sock, jid, { text: `✅ تم الإرسال لـ ${n} جروب.` }, { quoted: m });
        } catch (e) { await safeSend(sock, jid, { text: `❌ ${e?.message || e}` }, { quoted: m }); }
        return true;
    }
    if (['.حظر', '.block'].includes(cmd)) {
        if (!isOwner(senderPhone) && !m.key.fromMe) { await safeSend(sock, jid, { text: '👑 للمالك فقط.' }, { quoted: m }); return true; }
        const cx = getCtx(m.message);
        const target = cx.participant || (args.replace(/\D/g, '') + '@s.whatsapp.net');
        if (!target || target === '@s.whatsapp.net') { await safeSend(sock, jid, { text: '⚠️ اعمل رد أو اكتب رقم.' }, { quoted: m }); return true; }
        try { await sock.updateBlockStatus(target, 'block'); await safeSend(sock, jid, { text: `✅ تم حظر ${phoneOf(target)}` }, { quoted: m }); }
        catch (e) { await safeSend(sock, jid, { text: `❌ ${e?.message || e}` }, { quoted: m }); }
        return true;
    }

    // رد تلقائي "السلام عليكم"
    if (body_text_matches_salam(getText(m.message))) {
        await safeSend(sock, jid, { text: '🌹 وعليكم السلام ورحمة الله وبركاته' }, { quoted: m });
        return true;
    }

    return false;
}

function body_text_matches_salam(t) {
    const n = (t || '').trim().toLowerCase();
    return n === 'السلام عليكم' || n === 'سلام عليكم' || n === 'السلام عليكم ورحمة الله';
}

// ═════════════ بدء البوت ═════════════
let sockRef = null;

async function startBot() {
    const { state, saveCreds } = await useMultiFileAuthState(CONFIG.authDir);
    const { version } = await fetchLatestBaileysVersion();

    let phoneNumber = null;
    if (!state.creds.registered) {
        const input = await ask('╔══════════════════════════════╗\n║ أدخل رقم واتساب (مثال: 8562052709624): ');
        phoneNumber = input.replace(/\D/g, '');
        if (!phoneNumber) { console.log('[-] رقم غير صالح.'); process.exit(1); }
    }

    const sock = makeWASocket({
        version, logger,
        auth: { creds: state.creds, keys: makeCacheableSignalKeyStore(state.keys, logger) },
        browser: [CONFIG.botName, 'Chrome', '10.0.0'],
        syncFullHistory: false,
        shouldSyncHistoryMessage: () => false,
        cachedGroupMetadata: async (jid) => {
            const c = metaCache.get(jid);
            if (c && Date.now() - c.ts < CONFIG.metaTTL) return c.meta;
            if (!sockRef) return undefined;
            try {
                const m = await sockRef.groupMetadata(jid);
                metaCache.set(jid, { meta: m, ts: Date.now() });
                return m;
            } catch { return undefined; }
        },
    });
    sockRef = sock;

    let pairingRequested = false;

    sock.ev.on('connection.update', async (u) => {
        const { connection, lastDisconnect, qr } = u;
        if (qr && phoneNumber && !pairingRequested) {
            pairingRequested = true;
            try {
                let code = await sock.requestPairingCode(phoneNumber);
                code = code?.match(/.{1,4}/g)?.join('-') || code;
                console.log(`\n╔══════════════════════════════╗\n║ 💀 كود الربط: ${code}\n╚══════════════════════════════╝\n`);
            } catch (e) { console.log('[-] فشل:', e?.message || e); process.exit(1); }
        }
        if (connection === 'close') {
            const sc = lastDisconnect?.error?.output?.statusCode;
            const noRetry = [DisconnectReason.loggedOut, DisconnectReason.forbidden, DisconnectReason.connectionReplaced, DisconnectReason.multideviceMismatch];
            const rc = !noRetry.includes(sc);
            console.log(`[-] انقطع (${sc ?? '?'}). إعادة المحاولة: ${rc ? 'نعم' : 'لا'}`);
            if (rc) setTimeout(startBot, sc === DisconnectReason.restartRequired ? 0 : CONFIG.reconnectDelay);
            else if (sc === DisconnectReason.loggedOut) console.log(`[!] احذف ${CONFIG.authDir} وأعد التشغيل.`);
        } else if (connection === 'open') {
            console.log(`\n╔══════════════════════════════╗\n║ ✅ ${CONFIG.botName} v${CONFIG.version} متصل!\n║ 👑 ${DEV.ar}\n╚══════════════════════════════╝\n`);
        }
    });

    sock.ev.on('creds.update', saveCreds);

    sock.ev.on('group-participants.update', async ({ id, participants, action }) => {
        try {
            const meta = await getMeta(sock, id);
            if (!meta) return;
            for (const p of participants) {
                if (action === 'add' && settings.welcome[id]) {
                    await safeSend(sock, id, { text: `👋💀 أهلاً @${phoneOf(p)} في *${meta.subject}*!\n🌟 نورت الجروب يا وحش!`, mentions: [p] });
                } else if (action === 'remove' && settings.goodbye[id]) {
                    await safeSend(sock, id, { text: `👋 وداعاً @${phoneOf(p)} من *${meta.subject}*` });
                }
            }
            metaCache.delete(id);
        } catch (e) { console.log('[!] participants:', e?.message); }
    });

    sock.ev.on('call', async (calls) => {
        for (const c of calls) {
            if (c.status === 'offer' && settings.anticall) {
                try { await sock.rejectCall(c.id, c.from); } catch {}
            }
        }
    });

    sock.ev.on('messages.upsert', async ({ messages, type }) => {
        if (type !== 'notify') return;
        for (const m of messages) {
            if (!m.message) continue;
            const jid = m.key.remoteJid;
            if (!jid || jid === 'status@broadcast') continue;
            if (m.key.fromMe && sentIds.has(m.key.id)) continue;

            stats.msgs++;
            const isGroup = jid.endsWith('@g.us');
            const proto = unwrap(m.message).protocolMessage;

            if (settings.autoread && !m.key.fromMe && !isGroup) {
                try { await sock.readMessages([m.key]); } catch {}
            }

            // كشف حذف الرسائل
            if (proto?.type === 0 && proto?.key?.id) {
                if (isGroup && settings.antidelete[jid]) {
                    if (botDeleted.has(proto.key.id)) { botDeleted.delete(proto.key.id); continue; }
                    const orig = msgCache.get(proto.key.id);
                    if (orig && !orig.fromMe) {
                        const label = orig.pushName || phoneOf(orig.sender);
                        const content = orig.hasMedia ? '[📎 وسائط]' : (orig.text || '[رسالة]');
                        await safeSend(sock, jid, { text: `🚫 *حذف ${label}:*\n\n${content}` });
                    }
                }
                continue;
            }

            // كشف View Once
            if (isGroup && settings.antivo[jid] && !m.key.fromMe) {
                const raw = m.message;
                const isVO = raw.viewOnceMessage || raw.viewOnceMessageV2 || raw.viewOnceMessageV2Extension;
                if (isVO) {
                    try {
                        const buf = await downloadMediaMessage(m, 'buffer', {}, { logger, reuploadRequest: sock.updateMediaMessage });
                        const inner = unwrap(isVO.message ? isVO : isVO);
                        const img = inner.imageMessage || inner.videoMessage;
                        if (img && buf) {
                            if (inner.imageMessage) await safeSend(sock, jid, { image: buf, caption: `👁️ *صورة مرة واحدة* من @${phoneOf(m.key.participant || jid)}`, mentions: [m.key.participant] });
                            else await safeSend(sock, jid, { video: buf, caption: `👁️ *فيديو مرة واحدة* من @${phoneOf(m.key.participant || jid)}`, mentions: [m.key.participant] });
                        }
                    } catch (e) { console.log('[!] antivo:', e?.message); }
                }
            }

            const body = getText(m.message);
            if (!body) { cacheMsg(m); continue; }
            cacheMsg(m);

            const senderJid = m.key.participant || jid;
            const senderPhone = phoneOf(senderJid);

            // فحص اللعبة النشطة
            const game = activeGames.get(jid);
            if (game && !body.startsWith(CONFIG.prefix)) {
                if (await handleGameAnswer(sock, m, jid, senderJid, senderPhone, body, game)) continue;
            }

            // حماية الجروب
            if (isGroup) {
                const meta = await getMeta(sock, jid);
                const senderP = meta ? findPart(meta, [senderJid, m.key.participantAlt]) : null;
                const senderIsAdmin = isOwner(senderPhone) || isAdmin(senderP);

                if (settings.antilink[jid] && !senderIsAdmin && LINK_RE.test(body)) {
                    botDeleted.add(m.key.id);
                    try { await sock.sendMessage(jid, { delete: m.key }); } catch {}
                    await safeSend(sock, jid, { text: `🚫 @${senderPhone} الروابط ممنوعة!`, mentions: [senderJid] });
                    continue;
                }
                if (settings.antiflood[jid] && !senderIsAdmin && checkFlood(senderPhone)) {
                    const last = floodWarn.get(senderPhone) || 0;
                    if (Date.now() - last > 30000) {
                        floodWarn.set(senderPhone, Date.now());
                        await safeSend(sock, jid, { text: `🚫 @${senderPhone} اهدأ شوية!`, mentions: [senderJid] });
                    }
                    continue;
                }
            }

            // رد السلام التلقائي
            if (body_text_matches_salam(body)) {
                await safeSend(sock, jid, { text: '🌹 وعليكم السلام ورحمة الله وبركاته' }, { quoted: m });
                continue;
            }

            const parts = body.split(/\s+/);
            const cmd = parts[0].toLowerCase();
            const args = body.slice(parts[0].length).trim();

            if (cmd.startsWith(CONFIG.prefix) || cmd.startsWith('!')) {
                stats.cmds++;
                const handled = await handleCommand(sock, m, jid, cmd, args, senderJid, senderPhone);
                if (handled) continue;
                if (isGroup) await handleGroup(sock, m, jid, cmd, args);
            }
        }
    });
}

process.on('unhandledRejection', (e) => console.log('[!] خطأ:', e?.message || e));
startBot().catch((e) => { console.log('[-] فشل التشغيل:', e?.message || e); process.exit(1); });
