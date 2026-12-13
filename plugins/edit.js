
'use strict';

const { Cosmo, dbController } = require('../lib');

const DB_NAME = 'message_edit_history';
let history = {};

try {
  history = dbController.read(DB_NAME, {}) || {};
} catch (_) {}

function save() {
  dbController.write(DB_NAME, history);
}

function getQuotedContext(msg) {
  return msg?.message?.extendedTextMessage?.contextInfo ||
    msg?.message?.imageMessage?.contextInfo ||
    msg?.message?.videoMessage?.contextInfo ||
    null;
}

function getText(content) {
  if (!content || typeof content !== 'object') return '';

  if (content.conversation) return content.conversation;

  for (const type of [
    'extendedTextMessage',
    'imageMessage',
    'videoMessage',
    'documentMessage'
  ]) {
    const value = content[type];
    if (value?.text) return value.text;
    if (value?.caption) return value.caption;
  }

  for (const value of Object.values(content)) {
    if (value && typeof value === 'object') {
      const result = getText(value);
      if (result) return result;
    }
  }

  return '';
}

function normalize(jid) {
  return String(jid || '').split(':')[0];
}

function getKey(ctx) {
  const quoted = getQuotedContext(ctx.msg);

  if (!quoted?.stanzaId || !quoted.quotedMessage) {
    return null;
  }

  const participant = quoted.participant;
  const isGroup = ctx.jid.endsWith('@g.us');

  if (isGroup) {
    if (!participant) return null;

    const ownIds = [
      ctx.sock.user?.id,
      ctx.sock.user?.lid
    ].filter(Boolean).map(normalize);

    if (!ownIds.includes(normalize(participant))) {
      return null;
    }
  }

  return {
    remoteJid: ctx.jid,
    id: quoted.stanzaId,
    fromMe: true,
    ...(participant ? { participant } : {})
  };
}

Cosmo({
  pattern: 'edit',
  fromMe: true,
  desc: 'Edit your own replied message',
  type: 'owner'
}, async (ctx) => {
  const { sock, msg, args, jid } = ctx;

  try {
    const key = getKey(ctx);
    if (!key) {
      return await sock.sendMessage(jid, {
        text: '_Reply to your own message with .edit new text_'
      }, { quoted: msg });
    }

    const newText = args.join(' ').trim();

    if (!newText) {
      return await sock.sendMessage(jid, {
        text: '_Example: .edit New message text_'
      }, { quoted: msg });
    }

    const id = `${jid}:${key.id}`;
    const original = getText(
      getQuotedContext(msg).quotedMessage
    );

    if (!original) {
      return await sock.sendMessage(jid, {
        text: '_Could not read the original message text._'
      }, { quoted: msg });
    }

    if (!history[id]) {
      history[id] = [original];
    }

    await sock.sendMessage(jid, {
      text: newText,
      edit: key
    });

    history[id].push(newText);
    save();

  } catch (error) {
    console.error('[EDIT ERROR]', error);
    await sock.sendMessage(jid, {
      text: `Edit failed: ${error.message}`
    }, { quoted: msg });
  }
});

Cosmo({
  pattern: 'unedit',
  fromMe: true,
  desc: 'Show edit history of your message',
  type: 'owner'
}, async (ctx) => {
  const { sock, msg, jid, args } = ctx;

  try {
    const key = getKey(ctx);

    if (!key) {
      return await sock.sendMessage(jid, {
        text: '_Reply to your own message with .unedit_'
      }, { quoted: msg });
    }

    const id = `${jid}:${key.id}`;
    const versions = history[id];

    if (!versions || versions.length < 2) {
      return await sock.sendMessage(jid, {
        text: '_No edit history found for this message._'
      }, { quoted: msg });
    }

    const number = Number(args[0]);

    if (args[0] && (!Number.isInteger(number) ||
        number < 1 || number > versions.length)) {
      return await sock.sendMessage(jid, {
        text: `_Only ${versions.length} versions found._`
      }, { quoted: msg });
    }

    const output = args[0]
      ? `*Version ${number}*\n\n${versions[number - 1]}`
      : '*Edit History*\n\n' +
        versions.map((v, i) =>
          `*${i + 1}.* ${v}`
        ).join('\n\n');

    await sock.sendMessage(jid, {
      text: output
    }, { quoted: msg });

  } catch (error) {
    console.error('[UNEDIT ERROR]', error);
    await sock.sendMessage(jid, {
      text: `History failed: ${error.message}`
    }, { quoted: msg });
  }
});
