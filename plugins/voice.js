const { downloadContentFromMessage } = require('@whiskeysockets/baileys');

async function getAudioData(message) {
  const candidates = [
    message.quoted?.message || message.quoted?.msg?.message,
    message.msg?.message?.extendedTextMessage?.contextInfo?.quotedMessage,
    message.msg?.message,
    message.message
  ].filter(Boolean);

  for (const container of candidates) {
    const node = container.audioMessage;
    if (node) {
      const stream = await downloadContentFromMessage(node, 'audio');
      const chunks = [];
      for await (const chunk of stream) {
        chunks.push(chunk);
      }
      return {
        buffer: Buffer.concat(chunks),
        mimetype: node.mimetype || (node.ptt ? 'audio/ogg; codecs=opus' : 'audio/mpeg')
      };
    }
  }
  return null;
}

async function sendText(message, text) {
  if (typeof message.reply === 'function') {
    return await message.reply(text);
  }
  const jid = message.jid || message.chat || message.key?.remoteJid;
  if (message.sock && typeof message.sock.sendMessage === 'function' && jid) {
    return await message.sock.sendMessage(jid, { text }, { quoted: message.msg || message });
  }
}

Cosmo(
  {
    pattern: 'voicemsg',
    fromMe: false,
    desc: 'Resend replied audio as a voice message (PTT)',
    type: 'tools'
  },
  async (message) => {
    try {
      const sock = message.sock || message.client;
      const jid = message.jid || message.chat || message.key?.remoteJid;
      if (!sock || typeof sock.sendMessage !== 'function' || !jid) {
        await sendText(message, '❌ Bot socket ലഭ്യമല്ല.');
        return;
      }

      const audioData = await getAudioData(message);
      if (!audioData || !audioData.buffer?.length) {
        await sendText(
          message,
          'ഒരു വോയ്സ് നോട്ടിനോ ഓഡിയോയ്ക്കോ *reply* ആയി *.voicemsg* എന്ന് അയക്കുക.'
        );
        return;
      }

      await sock.sendMessage(
        jid,
        {
          audio: audioData.buffer,
          ptt: true,
          mimetype: audioData.mimetype
        },
        { quoted: message.msg || message }
      );
    } catch (err) {
      await sendText(message, `❌ Voice Message Error: ${err.message || err}`);
    }
  }
);
