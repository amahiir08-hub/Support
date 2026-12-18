(() => {
    /*
     * D4NTES Match Support Claim — Android (Revenge / Vendetta-compatible plugin)
     * FF manager posts "Support · Needed" in a Match -> press its Claim button at once -> open that message.
     */
    const TARGET_GUILD_ID = "1376614588342341742";
    const TAG = "[D4NTES Support]";

    const { metro, ui, plugin, storage: vdStorage, logger } = vendetta;
    const { findByProps, findByStoreName, common } = metro;
    const { FluxDispatcher, React, ReactNative } = common;
    const storage = plugin.storage;

    const AuthenticationStore = findByStoreName("AuthenticationStore");
    const RestAPI = findByProps("getAPIBaseURL", "post") || findByProps("get", "post", "put", "del");
    const MessageActions = common.messageUtil || findByProps("sendMessage", "receiveMessage");
    const NavRouter = findByProps("transitionToGuild");

    function log(...args) {
        try { logger.log(TAG, ...args); } catch { }
        try { console.log(TAG, ...args); } catch { }
    }

    function toast(text) {
        if (storage.showToasts === false) return;
        try { ui.toasts.showToast(text); } catch { }
    }

    function vibrate() {
        if (!storage.vibrate) return;
        try { ReactNative.Vibration.vibrate([0, 200, 120, 200]); } catch { }
    }

    /* ---------- alert sound (played from a URL with Discord's own sound player) ---------- */
    const SOUND_ID = 73102;
    const SOUND_URL = "https://raw.githubusercontent.com/El-Mehdi-Taoufik/spear-sound/main/iphone-tone.mp3";
    let soundReady = null;
    let soundErrorShown = false;

    function soundManager() {
        return ReactNative.NativeModules && ReactNative.NativeModules.DCDSoundManager;
    }

    function prepareSound() {
        const SM = soundManager();
        if (!SM) return Promise.reject(new Error("DCDSoundManager not found"));
        return new Promise((resolve, reject) => {
            // Same call as the working "login-sound" Revenge plugin: continue even if err is set.
            SM.prepare(SOUND_URL, "music", SOUND_ID, (err, sound) => {
                if (err) log("sound prepare reported", err);
                resolve(sound);
            });
        });
    }

    let soundDurationMs = 3000;
    let soundPlaying = false;
    let soundTimer = null;

    function playSound() {
        if (storage.playSound === false) return;
        soundReady = soundReady || prepareSound();
        soundReady.then(sound => {
            const SM = soundManager();
            if (!SM) return;
            if (sound && sound.duration) soundDurationMs = Math.max(500, sound.duration * (sound.duration > 100 ? 1 : 1000));
            // Only stop a sound that this plugin actually started (stopping an idle player can crash Android).
            if (soundPlaying) {
                if (soundTimer) clearTimeout(soundTimer);
                try { SM.stop(SOUND_ID); } catch { }
                soundPlaying = false;
            }
            soundPlaying = true;
            SM.play(SOUND_ID);
            soundTimer = setTimeout(() => { soundPlaying = false; soundTimer = null; }, soundDurationMs);
        }).catch(e => {
            soundReady = null;
            log("sound failed", e);
            if (!soundErrorShown) { soundErrorShown = true; toast("Sout ma khdamch: " + ((e && e.message) || e)); }
        });
    }

    // Text from content, embeds and Components V2.
    function messageText(m) {
        const parts = [];
        if (typeof m.content === "string") parts.push(m.content);
        for (const e of m.embeds || []) {
            parts.push(e.title || "", e.description || "", (e.author && e.author.name) || "", (e.footer && e.footer.text) || "");
            for (const f of e.fields || []) parts.push(f.name || "", f.value || "");
        }
        const walk = c => {
            if (!c || typeof c !== "object") return;
            if (typeof c.content === "string") parts.push(c.content);
            if (typeof c.label === "string") parts.push(c.label);
            (c.components || []).forEach(walk);
            if (c.accessory) walk(c.accessory);
        };
        (m.components || []).forEach(walk);
        return parts.join("\n");
    }

    const SUPPORT_RE = /support needed|needs support/;

    function isSupportNeeded(m) {
        if (!m || !m.author || !m.author.bot) return false;
        return SUPPORT_RE.test(messageText(m).toLowerCase().replace(/[^a-z0-9]+/g, " "));
    }

    function matchNumber(m) {
        const r = messageText(m).match(/match\s*#?\s*(\d+)/i);
        return r ? r[1] : "?";
    }

    function isClaimLabel(label) {
        label = String(label || "").toLowerCase();
        if (!label || label.includes("unclaim")) return false;
        const words = label.replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
        return words === "claim" || words === "claim support" || words === "claim ticket";
    }

    function findClaimButton(message) {
        let found;
        const walk = c => {
            if (!c || typeof c !== "object" || found) return;
            if (c.type === 2 && c.custom_id && !c.disabled && isClaimLabel(c.label)) { found = c; return; }
            (c.components || []).forEach(walk);
            if (c.accessory) walk(c.accessory);
        };
        (message.components || []).forEach(walk);
        return found;
    }

    function openMessage(channelId, messageId) {
        try {
            if (MessageActions && MessageActions.jumpToMessage) {
                MessageActions.jumpToMessage({ channelId, messageId, flash: true });
                return "jumpToMessage";
            }
        } catch (e) { log("jumpToMessage failed", e); }
        try {
            if (NavRouter && NavRouter.transitionToGuild) {
                NavRouter.transitionToGuild(TARGET_GUILD_ID, channelId, messageId);
                return "transitionToGuild";
            }
        } catch (e) { log("transitionToGuild failed", e); }
        return "none";
    }

    async function pressButton(message, button) {
        if (!RestAPI) throw new Error("RestAPI not found");
        await RestAPI.post({
            url: "/interactions",
            body: {
                type: 3,
                nonce: Date.now().toString(),
                guild_id: TARGET_GUILD_ID,
                channel_id: message.channel_id,
                message_flags: message.flags || 0,
                message_id: message.id,
                application_id: message.application_id || message.author.id,
                session_id: AuthenticationStore.getSessionId(),
                data: { component_type: 2, custom_id: button.custom_id }
            }
        });
    }

    const handled = new Set();

    async function onMessageCreate({ message, optimistic }) {
        if (optimistic || !message || !message.id || message.guild_id !== TARGET_GUILD_ID) return;
        if (!isSupportNeeded(message) || handled.has(message.id)) return;
        handled.add(message.id);
        if (handled.size > 300) handled.delete(handled.values().next().value);

        // Claim first: the request is on its way before anything else runs.
        const button = storage.autoClaim ? findClaimButton(message) : undefined;
        const pressing = button ? pressButton(message, button) : undefined;

        const match = matchNumber(message);
        vibrate();
        toast(`Support: Match ${match} 🚨`);

        // Run sound + jump after Discord finishes delivering this message (never inside its dispatch).
        setTimeout(() => {
            try { playSound(); } catch (e) { log("sound error", e); }
            if (storage.autoJump) {
                try { openMessage(message.channel_id, message.id); } catch (e) { log("jump error", e); }
            }
        }, 0);

        if (!storage.autoClaim) return;
        if (!pressing) {
            log("no Claim button found in message", message.id);
            toast(`Match ${match}: bouton Claim ma tl9ach`);
            return;
        }
        try {
            await pressing;
            toast(`Claim tdar: Match ${match} ✅`);
        } catch (e) {
            log("claim failed", e);
            toast(`Claim ma tdarch ❌ (${(e && (e.status || e.message)) || "error"})`);
        }
    }

    function Settings() {
        vdStorage.useProxy(storage);
        const { FormSection, FormSwitchRow } = ui.components.Forms;
        const h = React.createElement;
        const sw = (key, label, sub) => h(FormSwitchRow, {
            label, subLabel: sub, value: !!storage[key], onValueChange: v => { storage[key] = v; }
        });
        return h(ReactNative.ScrollView, { style: { flex: 1 } },
            h(FormSection, { title: "D4NTES Match Support Claim" },
                sw("autoJump", "Auto Jump", "Open the Match when Support · Needed appears"),
                sw("autoClaim", "Auto Claim", "Press Claim on that Support · Needed message"),
                sw("vibrate", "Vibrate", "Vibrate when a support call arrives"),
                sw("playSound", "Sound", "Play the alert sound when a support call arrives"),
                sw("showToasts", "Toasts", "Show small messages (Claim done / failed)")
            )
        );
    }

    return {
        onLoad() {
            const defaults = { autoJump: true, autoClaim: true, vibrate: true, playSound: true, showToasts: true };
            for (const [k, v] of Object.entries(defaults)) if (storage[k] === undefined) storage[k] = v;
            FluxDispatcher.subscribe("MESSAGE_CREATE", onMessageCreate);
            soundReady = prepareSound();
            soundReady.catch(e => { soundReady = null; log("sound prepare failed", e); });
            log("started; RestAPI:", !!RestAPI);
            if (!RestAPI) toast("D4NTES Support: RestAPI ma tl9atch, Claim ma ghadich ykhdem");
        },
        onUnload() {
            FluxDispatcher.unsubscribe("MESSAGE_CREATE", onMessageCreate);
        },
        settings: Settings
    };
})()
