
'use strict';

const { Cosmo } = require('../../lib');

const STATUS_JID = 'status@broadcast';

let isEnabled = false;
let activeSocket = null;
let statusHandler = null;

const processedStatuses = new Set();
const MAX_CACHE = 3000;

// Send command replies
async function sendReply(sock, jid, msg, text) {
    return sock.sendMessage(
        jid,
        { text },
        { quoted: msg }
    );
}

// Remove the previous status listener
function stopAutoStatus() {
    if (activeSocket && statusHandler) {
        try {
            activeSocket.ev.off(
                'messages.upsert',
                statusHandler
            );
        } catch (error) {
            try {
                activeSocket.ev.removeListener(
                    'messages.upsert',
                    statusHandler
                );
            } catch {}
        }
    }

    activeSocket = null;
    statusHandler = null;
    isEnabled = false;
}

// Start automatic status viewing
function startAutoStatus(sock) {

    if (!sock || !sock.ev || typeof sock.readMessages !== 'function') {
        throw new Error('Baileys socket is not available.');
    }

    // Prevent duplicate listeners
    if (
        isEnabled &&
        activeSocket === sock &&
        statusHandler
    ) {
        return;
    }

    stopAutoStatus();

    activeSocket = sock;
    isEnabled = true;

    statusHandler = async (event) => {

        if (!isEnabled || !event || !Array.isArray(event.messages)) {
            return;
        }

        for (const update of event.messages) {

            try {
                const key = update?.key;

                // Only WhatsApp status messages
                if (!key) continue;
                if (key.remoteJid !== STATUS_JID) continue;
                if (!key.id || !key.participant) continue;
                if (key.fromMe) continue;

                // Avoid processing the same status twice
                const statusId =
                    `${key.participant}:${key.id}`;

                if (processedStatuses.has(statusId)) {
                    continue;
                }

                processedStatuses.add(statusId);

                // Keep cache size limited
                if (processedStatuses.size > MAX_CACHE) {
                    const first =
                        processedStatuses.values().next().value;

                    processedStatuses.delete(first);
                }

                // Mark status as read
                await sock.readMessages([key]);

                console.log(
                    '[AUTO STATUS VIEW] Status viewed:',
                    key.participant
                );

            } catch (error) {
                console.error(
                    '[AUTO STATUS VIEW] Error:',
                    error.message
                );
            }
        }
    };

    sock.ev.on('messages.upsert', statusHandler);
}

// Auto Status View command
Cosmo(
    {
        pattern: 'autostatusview',
        fromMe: true,
        desc: 'Enable or disable automatic WhatsApp status viewing',
        type: 'owner'
    },

    async (message) => {

        const {
            sock,
            jid,
            msg,
            args
        } = message;

        const action = String(
            (args || [])[0] || ''
        ).trim().toLowerCase();

        // ON command
        if (action === 'on') {

            try {
                startAutoStatus(sock);

                return await sendReply(
                    sock,
                    jid,
                    msg,
                    '✅ AUTO STATUS VIEW ENABLED\n\n' +
                    'New WhatsApp statuses will automatically be marked as viewed.\n\n' +
                    'Use .autostatusview off to disable.'
                );

            } catch (error) {

                return await sendReply(
                    sock,
                    jid,
                    msg,
                    '❌ FAILED TO ENABLE AUTO STATUS VIEW\n\n' +
                    error.message
                );
            }
        }

        // OFF command
        if (action === 'off') {

            stopAutoStatus();

            return await sendReply(
                sock,
                jid,
                msg,
                '⛔ AUTO STATUS VIEW DISABLED\n\n' +
                'Automatic status viewing has been stopped.'
            );
        }

        // Help
        return await sendReply(
            sock,
            jid,
            msg,
            '📌 AUTO STATUS VIEW SETTINGS\n\n' +
            'Enable:\n' +
            '.autostatusview on\n\n' +
            'Disable:\n' +
            '.autostatusview off'
        );
    }
);
