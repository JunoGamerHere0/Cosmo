
'use strict';

const { Cosmo, dbController } = require('../lib');

const DB_NAME = 'unedit_history';
const hooked = new WeakSet();

let state = {
  messages: {},
  edits: []
};

try {
  const saved = dbController.read(DB_NAME, {});
  state = {
    messages: saved?.messages || {},
    edits: saved?.edits || []
  };
} catch (_) {}

function save() {
  try {
    dbController.write(DB_NAME, state);
  } catch (e) {
    console.error('[UNEDIT] Save failed:', e.message);
  }
}

function getText(content, depth = 0) {
  if (!content || typeof content !== 'object' || depth > 8) {
    return '';
  }

  if (typeof content.conversation === 'string') {
    return content.conversation;
  }

  for (const type of [
    'extendedTextMessage',
    'imageMessage',
    'videoMessage',
    'documentMessage'
  ]) {
    const item = content[type];

    if (typeof item?.text === 'string') return item.text;
    if (typeof item?.caption === 'string') return item.caption;
  }

  for (const [key, value] of Object.entries(content)) {
    if (key === 'messageContextInfo') continue;

    if (value && typeof value === 'object') {
      const result = getText(value, depth + 1);
      if (result) return result;
    }
  }

  return '';
}

function makeId(jid, id) {
  return `${jid}:${id}`;
}

function ensureListener(sock) {
  if (!sock?.ev || hooked.has(sock)) return;

  hooked.add(sock);

  // Save original incoming and outgoing messages.
  sock.ev.on('messages.upsert', ({ messages, type }) => {
    if (type !== 'notify') return;

    let changed = false;

    for (const msg of messages || []) {
      const jid = msg.key?.remoteJid;
      const id = msg.key?.id;
      const text = getText(msg.message);

      if (!jid || !id || !text) continue;

      const key = makeId(jid, id);

      if (!state.messages[key]) {
        state.messages[key] = {
          jid,
          id,
          text,
          fromMe: !!msg.key.fromMe,
          time: Date.now()
        };

        changed = true;
      }
    }

    if (changed) {
      const keys = Object.keys(state.messages);

      if (keys.length > 5000) {
        for (const key of keys.slice(0, keys.length - 5000)) {
          delete state.messages[key];
        }
      }

      save();
    }
  });

  // Detect WhatsApp message edits.
  sock.ev.on('messages.update', (updates) => {
    for (const item of updates || []) {
      const key = item.key;
      const edited = item.update?.message?.editedMessage;

      if (!key?.remoteJid || !key?.id || !edited) continue;

      const newText = getText(edited.message || edited);

      if (!newText) continue;

      const id = makeId(key.remoteJid, key.id);
      const old = state.messages[id];

      const oldText = old?.text || null;

      state.edits.push({
        jid: key.remoteJid,
        id: key.id,
        original: oldText,
        edited: newText,
        time: Date.now()
      });

      state.messages[id] = {
        jid: key.remoteJid,
        id: key.id,
        text: newText,
        fromMe: !!key.fromMe,
        time: Date.now()
      };

      console.log('[UNEDIT] Edit detected:', key.id);
    }

    if (updates?.length) {
      if (state.edits.length > 2000) {
        state.edits = state.edits.slice(-2000);
      }

      save();
    }
  });

  console.log('[UNEDIT] Message listener active');
}

// Attach listener when bot is ready.
Cosmo({ on: 'ready' }, (sock) => {
  ensureListener(sock);
});

// Only one command: .unedit
Cosmo({
  pattern: 'unedit',
  fromMe: true,
  desc: 'Show edited message history in this chat',
  type: 'owner'
}, async (ctx) => {
  const { sock, jid, msg } = ctx;

  ensureListener(sock);

  try {
    const list = state.edits
      .filter(item => item.jid === jid)
      .slice(-5)
      .reverse();

    if (!list.length) {
      return await sock.sendMessage(jid, {
        text: '*No edit history found in this chat.*\n\nBot must capture the original message before it is edited.'
      }, { quoted: msg });
    }

    const output = list.map((item, index) => {
      return [
        `*Edit ${index + 1}*`,
        `Original: ${item.original || '(Original text not captured)'}`,
        `Edited: ${item.edited}`,
        `Time: ${new Date(item.time).toLocaleString('en-IN', {
          timeZone: 'Asia/Kolkata'
        })}`
      ].join('\n');
    }).join('\n\n━━━━━━━━━━━━━━\n\n');

    await sock.sendMessage(jid, {
      text: `*WHATSAPP EDIT HISTORY*\n\n${output}`
    }, { quoted: msg });

  } catch (e) {
    console.error('[UNEDIT ERROR]', e);

    await sock.sendMessage(jid, {
      text: `Unedit failed: ${e.message}`
    }, { quoted: msg });
  }
});
