// Channel mute handling for the encoder press action.
//
// The GoXLR daemon can only truly mute a channel that sits on a fader, or the Mic via the cough button.
// Every other channel is simulated by setting its volume to 0, and remembering the previous values so
// they can be restored on the next toggle.

// Key: `${serial}/${channel}`, Value: {volume, sub_volume}
const simulatedMutes = {};

// Returns how a channel can be muted:
//   {type: "fader", fader, state}  - the channel sits on a fader
//   {type: "cough", state}         - the channel is the Mic, and the cough button is in toggle mode
//   {type: "volume"}               - simulated by setting the volume to 0
function findChannelMute(serial, channel) {
    let mixer = status.mixers[serial];

    for (let fader of Object.keys(mixer.fader_status)) {
        if (mixer.fader_status[fader].channel === channel) {
            return {type: "fader", fader: fader, state: mixer.fader_status[fader].mute_state};
        }
    }

    // The daemon rejects cough mute commands while the button is in hold mode.
    if (channel === "Mic" && mixer.cough_button.is_toggle === true) {
        return {type: "cough", state: mixer.cough_button.state};
    }

    return {type: "volume"};
}

// Returns the submix input for a channel, or undefined if submixes are unavailable or disabled.
function getSubmixInput(levels, channel) {
    if (levels.submix_supported === true && levels.submix !== null) {
        return levels.submix.inputs[channel];
    }
    return undefined;
}

// True only for a real mute (fader or cough button). Volume-simulated channels are not reported as muted.
function isChannelMuted(serial, channel) {
    if (channel === undefined || status === undefined || status.mixers[serial] === undefined) {
        return false;
    }

    let mute = findChannelMute(serial, channel);
    if (mute.type === "fader" || mute.type === "cough") {
        return mute.state !== "Unmuted";
    }
    return false;
}

// True when a volume mute is in effect: we stored an entry and the channel is still silent.
function isVolumeSilenced(serial, channel) {
    if (channel === undefined || status === undefined || status.mixers[serial] === undefined) {
        return false;
    }

    let entry = simulatedMutes[`${serial}/${channel}`];
    if (entry === undefined) {
        return false;
    }

    let levels = status.mixers[serial].levels;
    let submixInput = getSubmixInput(levels, channel);
    let submixSilent = (submixInput === undefined) || (submixInput.volume === 0);
    return levels.volumes[channel] === 0 && submixSilent;
}

// Simulates a mute by volume, remembering the previous values. Returns false if the channel is already silent.
function silenceVolume(serial, channel, levels) {
    let key = `${serial}/${channel}`;
    let submixInput = getSubmixInput(levels, channel);
    let mainVolume = levels.volumes[channel];
    let submixVolume = (submixInput !== undefined) ? submixInput.volume : 0;
    if (mainVolume === 0 && submixVolume === 0) {
        // Already silent, so there is nothing to restore later.
        return false;
    }

    let hasSeparateSubmix = (submixInput !== undefined && !submixInput.linked);
    simulatedMutes[key] = {
        volume: mainVolume,
        sub_volume: hasSeparateSubmix ? submixVolume : undefined,
    };

    // A linked submix is moved by the daemon along with the main volume, so sending both causes rounding drift.
    sendVolume(serial, channel, 0);
    if (hasSeparateSubmix) {
        sendSubVolume(serial, channel, 0);
    }
    return true;
}

// Returns true if a command was sent, false if nothing can be done for this channel.
function toggleChannelMute(serial, channel) {
    if (channel === undefined || status === undefined || status.mixers[serial] === undefined) {
        return false;
    }

    let mute = findChannelMute(serial, channel);

    if (mute.type === "fader") {
        // Respects the mute function the user set on the fader (including All).
        let newValue = (mute.state === "Unmuted") ? "MutedToX" : "Unmuted";
        sendMute(serial, mute.fader, newValue);
        return true;
    }

    if (mute.type === "cough") {
        let newValue = (mute.state === "Unmuted") ? "MutedToX" : "Unmuted";
        sendMicMute(serial, newValue);
        return true;
    }

    // Simulated mute by volume.
    let key = `${serial}/${channel}`;
    let levels = status.mixers[serial].levels;
    let submixInput = getSubmixInput(levels, channel);

    if (isVolumeSilenced(serial, channel)) {
        let entry = simulatedMutes[key];
        sendVolume(serial, channel, entry.volume);
        // A linked submix follows the main volume, so only restore it separately when it is not linked.
        if (submixInput !== undefined && !submixInput.linked && entry.sub_volume !== undefined) {
            sendSubVolume(serial, channel, entry.sub_volume);
        }
        delete simulatedMutes[key];
        return true;
    }

    return silenceVolume(serial, channel, levels);
}
