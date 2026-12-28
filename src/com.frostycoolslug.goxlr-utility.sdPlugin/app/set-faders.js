const setFaders = new Action('com.zeddydy.goxlr-utility.set-faders');
const fadersMonitors = {};

// The action settings for each fader, and the fader letter the daemon uses for it.
const faderSettings = {
    "fader_a": "A",
    "fader_b": "B",
    "fader_c": "C",
    "fader_d": "D",
}

// External handlers for if the device disappears, or we're not connected..
function setFadersExternalStateChange() {
    // We should never fully remove the monitors, so that when the connection comes back we can reestablish them..
    for (let monitor of Object.keys(fadersMonitors)) {
        fadersMonitors[monitor].setState();
    }
}

/// Activators
setFaders.onKeyUp(({action, context, device, event, payload}) => {
    let serial = payload.settings.serial;
    let targets = getFaderTargets(payload.settings);
    let channels = Object.values(targets);

    if (!websocket.is_connected()) {
        console.warn("Not Connected to Utility, Unable to Execute");
        $SD.showAlert(context);
    } else if (status === undefined || status.mixers[serial] === undefined) {
        console.warn("Mixer isn't present, unable to perform action")
        $SD.showAlert(context);
    } else if (channels.length === 0) {
        console.warn("No faders configured, unable to perform action");
        $SD.showAlert(context);
    } else if (new Set(channels).size !== channels.length) {
        console.warn("Two faders target the same channel, unable to perform action");
        $SD.showAlert(context);
    } else {
        applyFaders(context, serial, targets);
        return;
    }

    // Stream Deck has already changed the state for this press, so put the real one back.
    fadersMonitors[context]?.setState();
});

/// Configuration
setFaders.onDidReceiveSettings(({action, event, context, device, payload}) => {
    createFadersMonitor(context, payload.settings);
});

setFaders.onWillAppear(({action, event, context, device, payload}) => {
    createFadersMonitor(context, payload.settings);
});

setFaders.onWillDisappear(({action, event, context, device, payload}) => {
    fadersMonitors[context].destroy();
    delete fadersMonitors[context];
});

/// Helpers
// Returns only the faders that have a channel configured, e.g. {A: "Mic", C: "Chat"}
function getFaderTargets(settings) {
    let targets = {};
    for (let setting of Object.keys(faderSettings)) {
        let channel = settings[setting];
        if (channel !== undefined && channel !== "unchanged") {
            targets[faderSettings[setting]] = ChannelNameReadable[channel];
        }
    }
    return targets;
}

async function applyFaders(context, serial, targets) {
    // Work from a local copy of the assignments, so each step sees the result of the previous one.
    // The mute state is kept alongside each fader's channel, so it moves with the channel on a swap.
    let faders = status.mixers[serial].fader_status;
    let current = {};
    let mutes = {};
    for (let fader of Object.values(faderSettings)) {
        current[fader] = faders[fader].channel;
        mutes[fader] = faders[fader].mute_state;
    }

    for (let fader of Object.values(faderSettings)) {
        let channel = targets[fader];
        if (channel === undefined || current[fader] === channel) {
            continue;
        }

        // If the channel was already on another fader, the daemon swaps the two faders, so the
        // other fader takes over this fader's old channel. Otherwise the old channel is simply replaced.
        let other = Object.keys(current).find(f => current[f] === channel);
        let oldChannel = current[fader];
        let oldMute = mutes[fader];
        let channelMute = (other !== undefined) ? mutes[other] : "Unmuted";

        try {
            await sendFader(serial, fader, channel);

            // The daemon unmutes a channel that leaves the faders and restores its volume. Silencing it
            // after the SetFader keeps it silent, as a volume restore before it would be undone.
            if (other === undefined && oldMute !== "Unmuted") {
                let response = await websocket.send_daemon_command("GetStatus");
                silenceVolume(serial, oldChannel, response.Status.mixers[serial].levels);
            }
        } catch (e) {
            console.warn(`Failed to assign ${channel} to fader ${fader}: ${e}`);
            $SD.showAlert(context);
            break;
        }

        if (other !== undefined) {
            current[other] = oldChannel;
            mutes[other] = oldMute;
        }
        current[fader] = channel;
        mutes[fader] = channelMute;
    }

    fadersMonitors[context]?.setState();
}

/// Monitors
function createFadersMonitor(context, settings) {
    let serial = settings.serial;
    let targets = getFaderTargets(settings);

    if (fadersMonitors[context] !== undefined) {
        if (!fadersMonitors[context].equal(context, serial, targets)) {
            fadersMonitors[context].destroy();
            fadersMonitors[context] = new FadersMonitor(context, serial, targets);
        }
    } else {
        fadersMonitors[context] = new FadersMonitor(context, serial, targets);
    }
    fadersMonitors[context].setState();
}

class FadersMonitor {
    // These are all arguably private, but because they're all used in the event scope, the event needs
    // access to them.
    context = undefined;

    serial = undefined;
    targets = undefined;

    faders = undefined;
    device = undefined;

    #event_handle = () => {};

    constructor(context, serial, targets) {
        this.context = context;
        this.serial = serial;
        this.targets = targets;

        this.faders = `/mixers/${serial}/fader_status/`;
        this.device = `/mixers/${serial}`

        let self = this;
        this.#event_handle = function(e) {
            self.#onEvent(self, e);
        }
        eventTarget.addEventListener("patch", this.#event_handle);
    }

    equal(context, serial, targets) {
        return (context === this.context && serial === this.serial && JSON.stringify(targets) === JSON.stringify(this.targets))
    }

    destroy() {
        eventTarget.removeEventListener("patch", this.#event_handle);
    }

    #onEvent(self, event) {
        let patch = event.patch;

        if (patch.path === self.device || patch.path.startsWith(self.faders)) {
            self.setState();
        }
    }

    setState() {
        if (status === undefined || status.mixers[this.serial] === undefined) {
            $SD.setImage(this.context, RedIcon);
            return;
        }

        let faders = status.mixers[this.serial].fader_status;
        let configured = Object.keys(this.targets);

        // With nothing configured there is nothing to match, so show grey.
        let matched = configured.length > 0 && configured.every(fader => faders[fader].channel === this.targets[fader]);

        $SD.setImage(this.context);
        $SD.setState(this.context, matched ? 0 : 1);
    }
}

/// IPC Commands
function sendFader(serial, fader, channel) {
    return websocket.send_command(serial, {
        "SetFader": [fader, channel]
    });
}
