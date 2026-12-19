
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
} catch (e) {
  console.log('[UNEDIT] Database load:', e.message);
}

function save() {
  try {
    dbController.write(DB_NAME, state);
  } catch (e) {
    console.error('[UNEDIT] Save failed:', e.message);
  }
}

function getText(content, depth = 0) {
  if (!content || typeof content !== 'object' || depth > 12) {
    return '';
  }

  if (typeof content.conversation === 'string') {
    return content.conversation;
  }

  const types = [
    'extendedTextMessage',
    'imageMessage',
    'videoMessage',
    'documentMessage',
    'audioMessage'
  ];

  for (const type of types) {
    const item = content[type];

    if (typeof item?.text === 'string') {
      return item.text;
    }

    if (typeof item?.caption === 'string') {
      return item.caption;
    }
  }

  const wrappers = [
    'ephemeralMessage',
    'viewOnceMessage',
    'viewOnceMessageV2',
    'documentWithCaptionMessage'
  ];

  for (const wrapper of wrappers) {
    if (content[wrapper]?.message) {
      const result = getText(
        content[wrapper].message,
        depth + 1
      );

      if (result) return result;
    }
  }

  for (const [key, value] of Object.entries(content)) {
    if (
      key === 'messageContextInfo' ||
      key === 'protocolMessage'
    ) continue;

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

function rememberMessage(msg) {
  const jid = msg.key?.remoteJid;
  const id = msg.key?.id;
  const text = getText(msg.message);

  if (!jid || !id || !text) return false;

  const key = makeId(jid, id);

  if (state.messages[key]) return false;

  state.messages[key] = {
    jid,
    id,
    text,
    fromMe: !!msg.key.fromMe,
    time: Date.now()
  };

  console.log('[UNEDIT] Original saved:', id);

  return true;
}

function handleEdit(item) {
  const key = item?.key;
  const edited = item?.update?.message?.editedMessage;

  if (!key?.remoteJid || !key?.id || !edited) {
    console.log('[UNEDIT] No valid edit payload found');
    return false;
  }

  const newText = getText(edited.message || edited);

  if (!newText) {
    console.log('[UNEDIT] Edited text unavailable');
    return false;
  }

  const id = makeId(key.remoteJid, key.id);
  const old = state.messages[id];

  const original = old?.text || null;

  state.edits.push({
    jid: key.remoteJid,
    id: key.id,
    original,
    edited: newText,
    fromMe: !!key.fromMe,
    time: Date.now()
  });

  state.messages[id] = {
    jid: key.remoteJid,
    id: key.id,
    text: newText,
    fromMe: !!key.fromMe,
    time: Date.now()
  };

  console.log('[UNEDIT] EDIT DETECTED');
  console.log('[UNEDIT] Original:', original);
  console.log('[UNEDIT] Edited:', newText);

  return true;
}

function ensureListener(sock) {
  if (!sock?.ev || hooked.has(sock)) return;

  hooked.add(sock);

  console.log('[UNEDIT] Listener started');

  // Capture original messages.
  sock.ev.on('messages.upsert', ({ messages, type }) => {
    if (type !== 'notify') return;

    let changed = false;

    for (const msg of messages || []) {
      if (!msg.key?.remoteJid || !msg.key?.id) continue;

      // Ignore status messages.
      if (msg.key.remoteJid === 'status@broadcast') continue;

      if (rememberMessage(msg)) {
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

  // Capture edited messages.
  sock.ev.on('messages.update', (updates) => {
    console.log('[UNEDIT] UPDATE EVENT RECEIVED');

    let changed = false;

    for (const item of updates || []) {
      try {
        console.log(
          '[UNEDIT] UPDATE:',
          JSON.stringify(item)
        );

        if (handleEdit(item)) {
          changed = true;
        }
      } catch (e) {
        console.error('[UNEDIT] Edit error:', e.message);
      }
    }

    if (changed) {
      if (state.edits.length > 2000) {
        state.edits = state.edits.slice(-2000);
      }

      save();
    }
  });
}

// Start listener when bot is ready.
Cosmo({ on: 'ready' }, (sock) => {
  ensureListener(sock);
});

// Only command: .unedit
Cosmo({
  pattern: 'unedit',
  fromMe: true,
  desc: 'Show WhatsApp message edit history',
  type: 'owner'
}, async (ctx) => {
  const { sock, jid, msg } = ctx;

  ensureListener(sock);

  try {
    const list = state.edits
      .filter(item => item.jid === jid)
      .slice(-10)
      .reverse();

    if (!list.length) {
      return await sock.sendMessage(jid, {
        text:
          '*NO EDIT HISTORY FOUND*\n\n' +
          'Bot has not captured any edits in this chat yet.\n\n' +
          'Make sure the bot was online before the message was edited.'
      }, { quoted: msg });
    }

    const output = list.map((item, index) => {
      return [
        `*EDIT ${index + 1}*`,
        `Original: ${item.original || '(Original not captured)'}`,
        `Edited: ${item.edited}`,
        `Time: ${new Date(item.time).toLocaleString('en-IN', {
          timeZone: 'Asia/Kolkata'
        })}`
      ].join('\n');
    }).join('\n\n--------------------\n\n');

    await sock.sendMessage(jid, {
      text: '*WHATSAPP EDIT HISTORY*\n\n' + output
    }, { quoted: msg });

  } catch (e) {
    console.error('[UNEDIT COMMAND ERROR]', e);

    await sock.sendMessage(jid, {
      text: `Unedit failed: ${e.message}`
    }, { quoted: msg });
  }
});

console.log('[UNEDIT] Plugin loaded');
