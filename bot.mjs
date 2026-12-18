/**
 * ON1 Bot v5.0 - Advanced WhatsApp Bot
 * Owner: OMAR ABDALNASER SAAD
 */

import makeWASocket, {
    useMultiFileAuthState,
    DisconnectReason,
    fetchLatestBaileysVersion,
    makeCacheableSignalKeyStore,
} from '@whiskeysockets/baileys';
import pino from 'pino';
import readline from 'readline';
import fs from 'fs';

// ══════════════ الإعدادات ══════════════
const CONFIG = {
    botName: 'ON1 Bot',
    version: '5.0',
    ownerNumbers: ['8562052709624'],
    stepDelayMs: 3000,
    reconnectDelayMs: 3000,
    cacheSize: 800,
    authDir: 'auth_info',
    settingsFile: 'settings.json',
};

// ══════════════ الحالة العامة ══════════════
const logger = pino({ level: 'silent' });
const busyChats = new Set();
const sentMsgIds = new Set();
const msgCache = new Map();
const floodMap = new Map();
const floodWarn = new Map();
const botDeletedIds = new Set();

let settings = { welcome: {}, antilink: {}, antiflood: {}, antidelete: {} };
try {
    if (fs.existsSync(CONFIG.settingsFile))
        settings = { ...settings, ...JSON.parse(fs.readFileSync(CONFIG.settingsFile, 'utf8')) };
} catch {}

function saveSettings() {
    try { fs.writeFileSync(CONFIG.settingsFile, JSON.stringify(settings, null, 2)); } catch {}
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ask = (t) => new Promise((res) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(t, (a) => { rl.close(); res(a); });
});

function unwrap(m) {
    if (!m) return {};
    if (m.ephemeralMessage?.message) return unwrap(m.ephemeralMessage.message);
    if (m.viewOnceMessage?.message) return unwrap(m.viewOnceMessage.message);
    if (m.viewOnceMessageV2?.message) return unwrap(m.viewOnceMessageV2.message);
    if (m.viewOnceMessageV2Extension?.message) return unwrap(m.viewOnceMessageV2Extension.message);
    if (m.documentWithCaptionMessage?.message) return unwrap(m.documentWithCaptionMessage.message);
    if (m.deviceSentMessage?.message) return unwrap(m.deviceSentMessage.message);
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
const isOwner = (ph) => CONFIG.ownerNumbers.includes(ph);

async function safeSend(sock, jid, content, opts = {}) {
    try {
        const r = await sock.sendMessage(jid, content, opts);
        if (r?.key?.id) {
            sentMsgIds.add(r.key.id);
            if (sentMsgIds.size > 500) sentMsgIds.delete(sentMsgIds.keys().next().value);
        }
        return r;
    } catch (e) { console.log('[!] send:', e?.message || e); return null; }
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
    if (msgCache.size > CONFIG.cacheSize) msgCache.delete(msgCache.keys().next().value);
}

function checkFlood(ph) {
    const now = Date.now();
    const arr = (floodMap.get(ph) || []).filter(t => now - t < 10000);
    arr.push(now);
    floodMap.set(ph, arr);
    return arr.length > 8;
}

const LINK_RE = /(https?:\/\/|www\.|chat\.whatsapp\.com\/|t\.me\/|bit\.ly|tinyurl\.com)/i;

const HELP_TEXT = `╭─「 *${CONFIG.botName} v${CONFIG.version}* 」
│
├─ 🛡️ *إدارة الجروب* (للمشرفين):
│  • .تاك / .tagall — منشن الكل
│  • .طرد / .kick — طرد عضو
│  • .رفع / .promote — ترقية
│  • .تنزيل / .demote — تنزيل
│  • .قفل / .close — إغلاق الجروب
│  • .فتح / .open — فتح الجروب
│  • .قفل-الكل / .lock — قفل المحادثة
│  • .فتح-الكل / .unlock — فتح المحادثة
│  • .حذف / .del — حذف رسالة (بالرد)
│  • .رابط / .link — رابط الدعوة
│  • .تجديد-الرابط / .revoke — تجديد الرابط
│  • .مشرفين / .admins — قائمة المشرفين
│  • .جروب / .info — معلومات الجروب
│  • .ترحيب / .welcome — تشغيل/إيقاف الترحيب
│
├─ 🔒 *الحماية* (للمشرفين):
│  • .حماية-روابط / .antilink
│  • .حماية-سبام / .antiflood
│  • .حماية-حذف / .antidelete
│
├─ ⚙️ *عامة*:
│  • .اوامر / .help
│  • .بنج / .ping
│  • .وقت / .time
│  • .معرف / .id
│  • .عن-البوت / .about
│
├─ 🎭 *ترفيه*:
│  • .hack / .اختراق — محاكاة اختراق
│  • .عملة / .flip
│  • .نرد / .dice
│
├─ 👑 *للمالك*:
│  • .اعادة / .restart
│  • .ايقاف / .shutdown
╰──────────────────────────`;

async function runHack(sock, m) {
    const jid = m.key.remoteJid;
    if (busyChats.has(jid)) return;
    busyChats.add(jid);
    const name = m.pushName || 'الضحية';
    const steps = [
        `🚨 [تحذير أمني ON1] 🚨\nتم رصد محاولة اختراق لـ *${name}*\nجاري سحب البيانات...`,
        `⚠️ تفريغ سجل المحادثات والكوكيز... 50%`,
        `🔥 Root Access — نقل الصلاحيات لـ OMARNUMBER1.`,
        `⚠️ تشفير الملفات وجهات الاتصال!`,
        `💀 السيطرة الكاملة لـ *ON1 Bot* (المطور: OMAR ABDALNASER SAAD).`,
        `📸 التقاط صورة الكاميرا الأمامية ورفعها...`,
        `🔴 إغلاق الجهاز عن بُعد!`,
    ];
    try {
        for (const s of steps) { await safeSend(sock, jid, { text: s }, { quoted: m }); await sleep(CONFIG.stepDelayMs); }
    } finally { busyChats.delete(jid); }
}

async function handleGroupCmd(sock, m, jid, cmd, args) {
    let meta;
    try { meta = await sock.groupMetadata(jid); }
    catch { await safeSend(sock, jid, { text: '⚠️ تعذر قراءة بيانات الجروب.' }, { quoted: m }); return; }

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
        const cands = [...mentions];
        if (ctx.participant) cands.push(ctx.participant);
        if (ctx.participantAlt) cands.push(ctx.participantAlt);
        if (args) { const d = args.replace(/\D/g, ''); if (d.length >= 8) cands.push(`${d}@s.whatsapp.net`); }
        const found = [];
        for (const c of cands) { const p = findPart(meta, [c]); if (p && !found.some(x => x.id === p.id)) found.push(p); }
        return found;
    };

    if (cmd === '.تاك' || cmd === '.tagall') {
        const parts = meta.participants || [];
        const txt = `📢 *منشن للكل*\n\n` + parts.map(p => `@${phoneOf(p.id)}`).join(' ') + (args ? `\n\n💬 ${args}` : '');
        await safeSend(sock, jid, { text: txt, mentions: parts.map(p => p.id) }, { quoted: m });
        return;
    }
    if (cmd === '.جروب' || cmd === '.info') {
        const admins = (meta.participants || []).filter(isAdmin);
        const txt = `📌 *معلومات الجروب*\n\n• الاسم: ${meta.subject || '-'}\n• الأعضاء: ${meta.participants?.length || 0}\n• المشرفون: ${admins.length}\n• الوصف: ${meta.desc || 'لا يوجد'}\n• الوضع: ${meta.announce ? 'مقفل (مشرفون فقط)' : 'مفتوح'}`;
        await safeSend(sock, jid, { text: txt }, { quoted: m });
        return;
    }
    if (cmd === '.مشرفين' || cmd === '.admins') {
        const admins = (meta.participants || []).filter(isAdmin);
        const txt = `🛡️ *المشرفون (${admins.length}):*\n\n` + admins.map((p, i) => `${i + 1}. @${phoneOf(p.id)}${p.admin === 'superadmin' ? ' 👑' : ''}`).join('\n');
        await safeSend(sock, jid, { text: txt, mentions: admins.map(p => p.id) }, { quoted: m });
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
            const msgs = { remove: `✅ طُرد @${phoneOf(target.id)}`, promote: `✅ رُفع @${phoneOf(target.id)} مشرفاً`, demote: `✅ نُزّل @${phoneOf(target.id)} لعضو` };
            await safeSend(sock, jid, { text: msgs[action], mentions: [target.id] }, { quoted: m });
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
        } catch (e) { await safeSend(sock, jid, { text: `❌ ${e?.message || e}` }, { quoted: m }); }
        return;
    }

    if (cmd === '.رابط' || cmd === '.link') {
        if (!(await reqB())) return;
        try { const c = await sock.groupInviteCode(jid); await safeSend(sock, jid, { text: `🔗 https://chat.whatsapp.com/${c}` }, { quoted: m }); }
        catch (e) { await safeSend(sock, jid, { text: `❌ ${e?.message || e}` }, { quoted: m }); }
        return;
    }
    if (cmd === '.تجديد-الرابط' || cmd === '.revoke') {
        if (!(await reqA()) || !(await reqB())) return;
        try { const c = await sock.groupRevokeInvite(jid); await safeSend(sock, jid, { text: `♻️ https://chat.whatsapp.com/${c}` }, { quoted: m }); }
        catch (e) { await safeSend(sock, jid, { text: `❌ ${e?.message || e}` }, { quoted: m }); }
        return;
    }

    if (cmd === '.حذف' || cmd === '.del') {
        if (!(await reqA())) return;
        if (!ctx.stanzaId) { await safeSend(sock, jid, { text: '⚠️ اعمل رد (Reply) على الرسالة.' }, { quoted: m }); return; }
        try {
            const qs = ctx.participant || '';
            await sock.sendMessage(jid, { delete: { remoteJid: jid, fromMe: phoneOf(qs) === phoneOf(sock.user?.id) || !qs, id: ctx.stanzaId, participant: qs || undefined } });
        } catch (e) { await safeSend(sock, jid, { text: `❌ ${e?.message || e}` }, { quoted: m }); }
        return;
    }

    const toggles = {
        '.ترحيب': ['welcome', 'الترحيب'], '.welcome': ['welcome', 'الترحيب'],
        '.حماية-روابط': ['antilink', 'حظر الروابط'], '.antilink': ['antilink', 'حظر الروابط'],
        '.حماية-سبام': ['antiflood', 'حظر السبام'], '.antiflood': ['antiflood', 'حظر السبام'],
        '.حماية-حذف': ['antidelete', 'كشف المحذوف'], '.antidelete': ['antidelete', 'كشف المحذوف'],
    };
    if (toggles[cmd]) {
        if (!(await reqA())) return;
        const [key, label] = toggles[cmd];
        settings[key][jid] = !settings[key][jid];
        saveSettings();
        await safeSend(sock, jid, { text: settings[key][jid] ? `✅ تم تشغيل ${label}.` : `🔕 تم إيقاف ${label}.` }, { quoted: m });
        return;
    }
}

async function startBot() {
    const { state, saveCreds } = await useMultiFileAuthState(CONFIG.authDir);
    const { version } = await fetchLatestBaileysVersion();

    let phoneNumber = null;
    if (!state.creds.registered) {
        const input = await ask('أدخل رقم الواتساب (مثال: 8562052709624): ');
        phoneNumber = input.replace(/\D/g, '');
        if (!phoneNumber) { console.log('[-] رقم غير صالح.'); process.exit(1); }
    }

    const sock = makeWASocket({
        version, logger,
        auth: { creds: state.creds, keys: makeCacheableSignalKeyStore(state.keys, logger) },
        browser: [CONFIG.botName, 'Chrome', '10.0.0'],
    });

    let pairingRequested = false;

    sock.ev.on('connection.update', async (u) => {
        const { connection, lastDisconnect, qr } = u;
        if (qr && phoneNumber && !pairingRequested) {
            pairingRequested = true;
            try {
                let code = await sock.requestPairingCode(phoneNumber);
                code = code?.match(/.{1,4}/g)?.join('-') || code;
                console.log(`\n╔══════════════════════════════╗\n║ كود الربط: ${code}\n╚══════════════════════════════╝\n`);
            } catch (e) { console.log('[-] فشل:', e?.message || e); process.exit(1); }
        }
        if (connection === 'close') {
            const sc = lastDisconnect?.error?.output?.statusCode;
            const noRetry = [DisconnectReason.loggedOut, DisconnectReason.forbidden, DisconnectReason.connectionReplaced, DisconnectReason.multideviceMismatch];
            const rc = !noRetry.includes(sc);
            console.log(`[-] انقطع (${sc ?? '?'}). إعادة المحاولة: ${rc ? 'نعم' : 'لا'}`);
            if (rc) setTimeout(startBot, sc === DisconnectReason.restartRequired ? 0 : CONFIG.reconnectDelayMs);
            else if (sc === DisconnectReason.loggedOut) console.log(`[!] احذف ${CONFIG.authDir} وأعد التشغيل.`);
        } else if (connection === 'open') {
            console.log(`\n[+] ✅ ${CONFIG.botName} v${CONFIG.version} متصل!\n`);
        }
    });

    sock.ev.on('creds.update', saveCreds);

    sock.ev.on('group-participants.update', async ({ id, participants, action }) => {
        if (action !== 'add' || !settings.welcome[id]) return;
        try {
            const meta = await sock.groupMetadata(id);
            for (const p of participants)
                await safeSend(sock, id, { text: `👋 أهلاً @${phoneOf(p)} في *${meta.subject}*!\nنورت الجروب 🌟`, mentions: [p] });
        } catch (e) { console.log('[!] welcome:', e?.message); }
    });

    sock.ev.on('messages.upsert', async ({ messages, type }) => {
        if (type !== 'notify') return;
        for (const m of messages) {
            if (!m.message) continue;
            const jid = m.key.remoteJid;
            if (!jid || jid === 'status@broadcast') continue;
            if (m.key.fromMe && sentMsgIds.has(m.key.id)) continue;

            const isGroup = jid.endsWith('@g.us');
            const botPhone = phoneOf(sock.user?.id);
            const proto = unwrap(m.message).protocolMessage;

            if (proto?.type === 0 && proto?.key?.id) {
                if (isGroup && settings.antidelete[jid]) {
                    if (botDeletedIds.has(proto.key.id)) { botDeletedIds.delete(proto.key.id); continue; }
                    const orig = msgCache.get(proto.key.id);
                    if (orig && !orig.fromMe) {
                        const label = orig.pushName || phoneOf(orig.sender);
                        const content = orig.hasMedia ? '[📎 وسائط]' : (orig.text || '[رسالة]');
                        await safeSend(sock, jid, { text: `🚫 *حذف ${label}:*\n\n${content}` });
                    }
                }
                continue;
            }

            const body = getText(m.message);
            if (!body) { cacheMsg(m); continue; }
            cacheMsg(m);

            const senderJid = m.key.participant || jid;
            const senderPhone = phoneOf(senderJid);
            console.log(`[MSG] ${isGroup ? '👥' : '💬'} fromMe=${m.key.fromMe} from=${senderPhone}: ${body.slice(0, 50)}`);

            const parts = body.split(/\s+/);
            const cmd = parts[0].toLowerCase();
            const args = body.slice(parts[0].length).trim();

            if (isGroup) {
                let meta = null;
                try { meta = await sock.groupMetadata(jid); } catch {}
                const senderP = meta ? findPart(meta, [senderJid, m.key.participantAlt]) : null;
                const senderIsAdmin = isOwner(senderPhone) || isAdmin(senderP);

                if (settings.antilink[jid] && !senderIsAdmin && LINK_RE.test(body)) {
                    botDeletedIds.add(m.key.id);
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

            if (['.اوامر', '.help', '.قائمة'].includes(cmd)) { await safeSend(sock, jid, { text: HELP_TEXT }, { quoted: m }); continue; }
            if (['.hack', '.اختراق', 'اختراق', '!اختراق', '!hack'].includes(cmd)) { runHack(sock, m); continue; }

            if (cmd === '.بنج' || cmd === '.ping') {
                const t0 = Date.now();
                const msg = await safeSend(sock, jid, { text: '🏓 ...' }, { quoted: m });
                const ms = Date.now() - t0;
                if (msg?.key) {
                    try { await sock.sendMessage(jid, { text: `⚡ ${ms}ms`, edit: msg.key }); }
                    catch { await safeSend(sock, jid, { text: `⚡ ${ms}ms` }, { quoted: m }); }
                }
                continue;
            }
            if (cmd === '.وقت' || cmd === '.time') {
                const n = new Date();
                await safeSend(sock, jid, { text: `🕐 ${n.toLocaleString('ar-EG')}\n📅 ${n.toUTCString()}` }, { quoted: m });
                continue;
            }
            if (cmd === '.معرف' || cmd === '.id') {
                const ctx = getCtx(m.message);
                const txt = `🆔 *المعرّفات:*\n• الشات: \`${jid}\`\n• المرسل: \`${senderJid}\`\n• الهاتف: \`${senderPhone}\`\n• البوت: \`${sock.user?.id}\`${ctx.participant ? `\n• رد على: \`${ctx.participant}\`` : ''}`;
                await safeSend(sock, jid, { text: txt }, { quoted: m });
                continue;
            }
            if (cmd === '.عن-البوت' || cmd === '.about') {
                await safeSend(sock, jid, { text: `🤖 *${CONFIG.botName}* v${CONFIG.version}\nالمطور: OMAR ABDALNASER SAAD` }, { quoted: m });
                continue;
            }
            if (cmd === '.عملة' || cmd === '.flip') {
                await safeSend(sock, jid, { text: `🪙 ${Math.random() < 0.5 ? 'صورة' : 'كتابة'}` }, { quoted: m });
                continue;
            }
            if (cmd === '.نرد' || cmd === '.dice') {
                await safeSend(sock, jid, { text: `🎲 ${Math.floor(Math.random() * 6) + 1}` }, { quoted: m });
                continue;
            }
            if (cmd === '.اعادة' || cmd === '.restart') {
                if (!isOwner(senderPhone) && !m.key.fromMe) { await safeSend(sock, jid, { text: '👑 للمالك فقط.' }, { quoted: m }); continue; }
                await safeSend(sock, jid, { text: '🔄 جاري إعادة التشغيل...' }, { quoted: m });
                await sleep(1500); process.exit(0);
            }
            if (cmd === '.ايقاف' || cmd === '.shutdown') {
                if (!isOwner(senderPhone) && !m.key.fromMe) { await safeSend(sock, jid, { text: '👑 للمالك فقط.' }, { quoted: m }); continue; }
                await safeSend(sock, jid, { text: '🛑 إيقاف كامل...' }, { quoted: m });
                await sleep(1000); process.exit(0);
            }

            if (isGroup) await handleGroupCmd(sock, m, jid, cmd, args);
        }
    });
}

process.on('unhandledRejection', (e) => console.log('[!] خطأ:', e?.message || e));
startBot().catch((e) => { console.log('[-] فشل التشغيل:', e?.message || e); process.exit(1); });
