const changeVolume = new Action('com.zeddydy.goxlr-utility.volume');
const encoderVolumeMonitors = {};
// Titles typed by the user, keyed by context. Entries are never deleted: the event is not guaranteed
// to be sent again when the action reappears.
const encoderTitles = {};

const MuteIcon = "data:image/svg+xml;charset=utf8," + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32"><path d="M4 12h6l8-7v22l-8-7H4z" fill="#fff"/><path d="M21 12l8 8M29 12l-8 8" stroke="#fff" stroke-width="3" stroke-linecap="round"/></svg>`);

// Value text and mute icon for the encoder layout. The icon replaces the value while muted.
function encoderValueFeedback(value, muted) {
    return {
        value: muted ? "" : value,
        mute_icon: {
            value: MuteIcon,
            opacity: muted ? 1 : 0
        }
    };
}

// Fader A..D is shown as 1..4 when an encoder follows a fader, otherwise "".
function encoderFaderNumber(settings) {
    return (settings.target === "fader") ? String("ABCD".indexOf(settings.fader) + 1) : "";
}

// An encoder that follows a fader uses whatever channel that fader holds right now. Returns a copy, the input is never changed.
function resolveEncoderSettings(settings) {
    if (settings.target !== "fader") {
        return settings;
    }

    let resolved = {...settings};
    let mixer = (status !== undefined) ? status.mixers[settings.serial] : undefined;
    let fader = (mixer !== undefined) ? mixer.fader_status[settings.fader] : undefined;
    let channel = (fader !== undefined) ? Object.keys(ChannelNameReadable).find((name) => ChannelNameReadable[name] === fader.channel) : undefined;

    resolved.channel = channel;
    resolved["sub-channel"] = channel;
    // These channels have no Mix B, so they always use Mix A.
    resolved.mix = (["LineOut", "MicMonitor", "Headphones"].includes(fader?.channel)) ? "A" : (settings.mix ?? "A");
    return resolved;
}

// Title above the encoder value. The user's typed title is a template with {Channel}, {Mix} and {Fader} placeholders,
// falling back to the channel name plus its mix suffix when there is no template.
// When an encoder follows a fader that has no channel right now, the channel is named by the fader instead.
function formatEncoderTitle(context, channel, mix, fader) {
    if (channel === undefined && fader !== "") {
        channel = "Fader " + fader;
    }
    let template = encoderTitles[context];
    if (template === undefined || template.trim() === "") {
        return channel + ((mix !== "") ? " [" + mix + "]" : "");
    }
    return template.replace(/\{(channel|mix|fader)\}/gi, (match, name) => {
        let key = name.toLowerCase();
        return (key === "channel") ? channel : (key === "mix") ? mix : fader;
    }).trim();
}

// External handlers for if the device disappears, or we're not connected..
function encoderVolumeMonitorExternalStateChange() {
    // We should never fully remove the mute monitors, so that when the connection comes back we can reestablish them..
    for (let monitor of Object.keys(encoderVolumeMonitors)) {
        encoderVolumeMonitors[monitor].setState();
    }
}

function createEncoderVolumeMonitor(context, settings) {
    if (encoderVolumeMonitors[context] !== undefined) {
        encoderVolumeMonitors[context].destroy();
    }
    encoderVolumeMonitors[context] = new EncoderVolumeMonitor(context, settings);
    encoderVolumeMonitors[context].setState();
}

class EncoderVolumeMonitor {
    // These are all arguably private, but because they're all used in the event scope, the event needs
    // access to them.
    context = undefined;

    // The encoder's action settings, for the fader style options
    settings = undefined;
    serial = undefined;
    mix = undefined;
    channel_a = undefined;
    channel_b = undefined;
    monitor_a = undefined;
    monitor_b = undefined;
    device = undefined;

    // The last style sent, so the images are only resent when they change
    last_style = undefined;

    #event_handle = () => {};

    constructor(context, settings) {
        this.context = context;
        this.settings = settings;
        this.serial = settings.serial;
        this.#refreshChannels();

        // Monitor for Submix Enable / Disable...
        this.monitor_submix = `/mixers/${this.serial}/levels/submix`;
        this.device = `/mixers/${this.serial}`

        this.fader_status = `/mixers/${this.serial}/fader_status/`;
        this.cough_button = `/mixers/${this.serial}/cough_button`;
        this.lighting_faders = `/mixers/${this.serial}/lighting/faders/`;

        let self = this;
        this.#event_handle = function(e) {
            self.#onEvent(self, e);
        }
        eventTarget.addEventListener("patch", this.#event_handle);
    }

    equal(context, serial, mix, channel_a, channel_b) {
        return (context === this.context && serial === this.serial && mix === this.mix && channel_a === ChannelNameReadable[this.channel_a] && channel_b === ChannelNameReadable[this.channel_b])
    }

    destroy() {
        eventTarget.removeEventListener("patch", this.#event_handle);
    }

    // The channels can follow a fader, so they're resolved again whenever the state is needed.
    #refreshChannels() {
        let resolved = resolveEncoderSettings(this.settings);
        this.mix = resolved.mix;
        this.channel_a = resolved.channel;
        this.channel_b = resolved['sub-channel'];
        this.monitor_a = `/mixers/${this.serial}/levels/volumes/${ChannelNameReadable[this.channel_a]}`;
        this.monitor_b = `/mixers/${this.serial}/levels/submix/inputs/${ChannelNameReadable[this.channel_b]}/volume`;
    }

    #onEvent(self, event) {
        let patch = event.patch;
        if (patch.path === self.device || patch.path === self.monitor_a || patch.path === self.monitor_b || patch.path === self.monitor_submix
            || patch.path.startsWith(self.fader_status) || patch.path.startsWith(self.cough_button)
            || patch.path.startsWith(self.lighting_faders)) {
            self.setState();
        }
    }

    setState() {
        this.#refreshChannels();

        if (!websocket.is_connected() || status === undefined || status.mixers[this.serial] === undefined) {
            let feedback = {
                indicator: {
                    value: 0
                },
                ...encoderValueFeedback("??", false),
                ...encoderStyleFeedback(undefined, undefined),
            };
            if (this.settings.target === "fader") {
                feedback.dial_title = formatEncoderTitle(this.context, undefined, "", encoderFaderNumber(this.settings));
            }
            $SD.setFeedback(this.context, feedback);
            // The next connected update must send the style again
            this.last_style = undefined;
            return;
        }

        let submix_supported = status.mixers[this.serial].levels.submix_supported === true;
        let submix_enabled = (status.mixers[this.serial].levels.submix !== null);

        // Before we do anything else, is the Mic Monitor active? A fader following Mic Monitor is shown normally.
        let ch_a = ChannelNameReadable[this.channel_a];
        if (submix_supported && submix_enabled && this.mix === "A" && ch_a === "MicMonitor" && this.settings.target !== "fader") {
            // Do nothing, we shouldn't be able to manipulate the Mic Monitor in this scenario
            return;
        }


        let channel = (this.mix === "A") ? this.channel_a : this.channel_b;
        // Make sure submixes are supported and enabled, and that this channel supports submixing
        let mix_label = "";
        if (submix_supported && submix_enabled) {
            if (this.mix === "A" && (ch_a === "LineOut" || ch_a === "MicMonitor" || ch_a === "Headphones")) {
                // Do Nothing
            } else {
                mix_label = this.mix;
            }
        }

        // Get the channel A volume regardless..
        let volume = status.mixers[this.serial].levels.volumes[ChannelNameReadable[this.channel_a]];

        if (this.mix === "B" && (!submix_supported || !submix_enabled)) {
            // Submixes are disabled, get the Channel A for the defined B..
            volume = status.mixers[this.serial].levels.volumes[ChannelNameReadable[this.channel_b]];
        } else if (this.mix === "B" && submix_supported && submix_enabled) {
            volume = status.mixers[this.serial].levels.submix.inputs[ChannelNameReadable[this.channel_b]].volume;
        }

        let percent = Math.round(((volume / 255) * 100));

        // The channel shown is the B channel in Mix B, otherwise the A channel.
        let shown_channel = (this.mix === "B") ? ChannelNameReadable[this.channel_b] : ch_a;
        let muted = isChannelMuted(this.serial, shown_channel);

        // Only send the background and icon when they change, as the images are large
        let style = encoderStyleFeedback(this.serial, shown_channel, this.settings);
        let styleJson = JSON.stringify(style);
        let styleParts = (styleJson !== this.last_style) ? style : {};
        this.last_style = styleJson;

        $SD.setFeedback(this.context, {
            dial_title: formatEncoderTitle(this.context, channel, mix_label, encoderFaderNumber(this.settings)),
            ...encoderValueFeedback(percent + "%", muted),
            indicator: {
                value: percent,
            },
            ...styleParts,
        });
    }
}


/// Activators
changeVolume.onKeyUp(({action, context, device, event, payload}) => {
    // Toggle the Setting..
    let serial = payload.settings.serial;
    let mix = payload.settings.mix;
    let mode = payload.settings.mode;

    let channel_a = ChannelNameReadable[payload.settings.channel];
    let channel_b = ChannelNameReadable[payload.settings["sub-channel"]];

    let volume = Math.round((payload.settings.volume / 100) * 255);

    if (!websocket.is_connected()) {
        console.warn("Not Connected to Utility, Unable to Execute");
        $SD.showAlert(context);
    } else if (status === undefined || status.mixers[serial] === undefined) {
        console.warn("Mixer isn't present, unable to perform action")
        $SD.showAlert(context);
    } else {
        let submix_supported = status.mixers[serial].levels.submix_supported === true;
        let submix_enabled = (status.mixers[serial].levels.submix !== null);

        // If submixes aren't supported, or enabled, always default back..
        if (!submix_supported || !submix_enabled || mix === "A") {
            let channel = channel_a;

            // If we have a B mix setup, the user has likely disabled submixes without reconfiguring this button,
            // so we'll fall back to the equivalent A mix for volume adjustment.
            if (mix === "B") {
                channel = channel_b;
            }

            if (mode === "set") {
                sendVolume(serial, channel, volume);
            } else {
                // Get the current volume for this channel..
                let current = status.mixers[serial].levels.volumes[channel];
                let newVolume = (mode === "up") ? (current + volume) : (current - volume);
                if (newVolume > 255) {
                    newVolume = 255;
                }
                if (newVolume < 0) {
                    newVolume = 0;
                }
                sendVolume(serial, channel, newVolume);
            }
        } else {
            // Submixes are enabled, and we're configured as channel B
            let channel = channel_b;

            if (mode === "set") {
                sendSubVolume(serial, channel, volume)
            } else {
                let current = status.mixers[serial].levels.submix.inputs[channel].volume;
                let newVolume = (mode === "up") ? (current + volume) : (current - volume);
                if (newVolume > 255) {
                    newVolume = 255;
                }
                if (newVolume < 0) {
                    newVolume = 0;
                }
                sendSubVolume(serial, channel, newVolume);
            }
        }
    }
});

changeVolume.onDialUp(({action, context, device, event, payload}) => {
    runEncoderAction(payload.settings.press_action ?? "mute", context, payload);
});

changeVolume.onTouchTap(({action, context, device, event, payload}) => {
    runEncoderAction(payload.settings.touch_action ?? "mix", context, payload);
});

function runEncoderAction(name, context, payload) {
    if (name === "mute") {
        toggleEncoderMute(context, payload);
    } else if (name === "mix") {
        switchMix(context, payload);
    }
}

function toggleEncoderMute(context, payload) {
    let settings = resolveEncoderSettings(payload.settings);
    let serial = settings.serial;
    let mix = settings.mix;

    if (!websocket.is_connected()) {
        console.warn("Not Connected to Utility, Unable to Execute");
        $SD.showAlert(context);
    } else if (status === undefined || status.mixers[serial] === undefined) {
        console.warn("Mixer isn't present, unable to perform action")
        $SD.showAlert(context);
    } else {
        let submix_supported = status.mixers[serial].levels.submix_supported === true;
        let submix_enabled = (status.mixers[serial].levels.submix !== null);

        let channel = ChannelNameReadable[(mix === "B") ? settings["sub-channel"] : settings.channel];

        if ((submix_supported && submix_enabled && channel === "MicMonitor") || channel === undefined) {
            $SD.showAlert(context);
            return;
        }

        if (!toggleChannelMute(serial, channel)) {
            $SD.showAlert(context);
        }
    }
}

function switchMix(context, payload) {
    // Ok, we're going to change the setting here and flip our mix if supported
    let resolved = resolveEncoderSettings(payload.settings);
    let serial = resolved.serial;
    let mix = resolved.mix;
    let channel_a = ChannelNameReadable[resolved.channel];

    if (!websocket.is_connected()) {
        console.warn("Not Connected to Utility, Unable to Execute");
        $SD.showAlert(context);
    } else if (status === undefined || status.mixers[serial] === undefined) {
        console.log(serial);

        console.warn("Mixer isn't present, unable to perform action")
        $SD.showAlert(context);
    } else {
        let submix_supported = status.mixers[serial].levels.submix_supported === true;
        let submix_enabled = (status.mixers[serial].levels.submix !== null);

        if (!submix_enabled || !submix_supported) {
            return;
        }

        if (mix === "A") {
            // We need to do some checks before switching to Mix B..
            if (channel_a === "LineOut" || channel_a === "MicMonitor" || channel_a === "Headphones") {
                // Do nothing, these channels dont have a Mix B.
                return;
            }
        }

        let settings = payload.settings;
        if (payload.settings.target === "fader") {
            // The fader picks the channels, so only the mix is saved.
            settings = {...payload.settings, mix: (mix === "A") ? "B" : "A"};
        } else {
            settings.mix = (mix === "A") ? "B" : "A";
            if (mix === "A") {
                // We need to set the Mix B channel
                settings["sub-channel"] = payload.settings.channel;
                settings.mix = "B";
            } else {
                settings.channel = payload.settings["sub-channel"];
                settings.mix = "A";
            }
        }

        $SD.setSettings(context, settings);
        $SD.getSettings(context);
    }
}

// This is incredibly similar to the button press above, but with some tiny changes
changeVolume.onDialRotate(({action, context, device, event, payload}) => {
    // Toggle the Setting..
    let settings = resolveEncoderSettings(payload.settings);
    let serial = settings.serial;
    let mix = settings.mix;
    let mode = settings.mode;

    let channel_a = ChannelNameReadable[settings.channel];
    let channel_b = ChannelNameReadable[settings["sub-channel"]];

    // Get the Adjustment, we're doing 2% per tick
    let adjustment = Math.round((2 / 100) * 255) * payload.ticks;

    if (!websocket.is_connected()) {
        console.warn("Not Connected to Utility, Unable to Execute");
        $SD.showAlert(context);
    } else if (status === undefined || status.mixers[serial] === undefined) {
        console.warn("Mixer isn't present, unable to perform action")
        $SD.showAlert(context);
    } else if (channel_a === undefined) {
        // A fader following no channel right now has nothing to adjust
        console.warn("Channel isn't resolved, unable to perform action");
        $SD.showAlert(context);
    } else {
        let submix_supported = status.mixers[serial].levels.submix_supported === true;
        let submix_enabled = (status.mixers[serial].levels.submix !== null);

        if (submix_supported && submix_enabled && channel_a === "MicMonitor") {
            // Throw an error, we shouldn't be able to change this
            $SD.showAlert(context);
            return;
        }

        let channel = channel_a;
        let current = status.mixers[serial].levels.volumes[channel];
        if (submix_supported && submix_enabled) {
            // Get the Mix Directly
            channel = (mix === "A") ? channel_a : channel_b;
            current = (mix === "A") ? status.mixers[serial].levels.volumes[channel] : status.mixers[serial].levels.submix.inputs[channel].volume;
        } else if ((!submix_supported || !submix_enabled) && mix === "B") {
            // User has likely disabled submixing without reconfiguring this button, in the inspector the MixB selection is handled
            // separately from the MixA dropdown (due to MixB being a subset of MixA), so set the equivilant channel here
            channel = channel_b;
            current =  status.mixers[serial].levels.volumes[channel];
        }

        // We ignore 'mode' in this configuration, adjust and clamp..
        let newVolume = current + adjustment;
        newVolume = Math.min(Math.max(newVolume, 0), 255);

        // Send the new value based on settings
        if (submix_supported && submix_enabled && mix === "B") {
            sendSubVolume(serial, channel, newVolume);
        } else {
            sendVolume(serial, channel, newVolume);
        }
    }
});

/// Configuration
changeVolume.onDidReceiveSettings(({action, event, context, device, payload}) => {
    createBasicMonitor(context, payload.settings.serial);
    setupEncoder(context, payload);
});

changeVolume.onWillAppear(({action, event, context, device, payload}) => {
    createBasicMonitor(context, payload.settings.serial);
    setupEncoder(context, payload);
});

changeVolume.onWillDisappear(({action, event, context, device, payload}) => {
    destroyBasicMontior(context);

    if (encoderVolumeMonitors[context] !== undefined) {
        encoderVolumeMonitors[context].destroy();
        delete encoderVolumeMonitors[context];
    }
});

changeVolume.onTitleParametersDidChange(({action, context, device, event, payload}) => {
    if (payload.controller === "Encoder") {
        encoderTitles[context] = payload.title ?? "";
        if (encoderVolumeMonitors[context] !== undefined) {
            encoderVolumeMonitors[context].setState();
        }
    }
});

function setupEncoder(context, payload) {
    if (payload.controller === "Encoder") {
        let settings = resolveEncoderSettings(payload.settings);
        let serial = settings.serial;
        let mix = settings.mix;
        let channel_a = settings.channel;
        let ch_a = ChannelNameReadable[settings.channel];
        let channel_b = settings["sub-channel"];
        let channel = (mix === "A") ? channel_a : channel_b;
        let mix_label = "";


        if (websocket.is_connected() && status !== undefined && status.mixers[serial] !== undefined) {
            let submix_supported = status.mixers[serial].levels.submix_supported === true;
            let submix_enabled = (status.mixers[serial].levels.submix !== null);

            // Make sure submixes are supported and enabled, and that this channel supports submixing
            if (submix_supported && submix_enabled) {
                // Are we Mix A using Line Out, MicMonitor or Headphones?
                if (mix === "A" && (ch_a === "LineOut" || ch_a === "MicMonitor" || ch_a === "Headphones")) {
                    // Do nothing..
                    console.log("NO MIX ADDED");
                } else {
                    mix_label = mix;
                }
            }
        }

        $SD.setFeedback(context, {
            dial_title: formatEncoderTitle(context, channel, mix_label, encoderFaderNumber(payload.settings)),
            indicator: {
                value: 0
            },
            ...encoderValueFeedback("??", false)
        })

        createEncoderVolumeMonitor(context, payload.settings);
    }
}

/// IPC Commands
function sendVolume(serial, channel, value) {
    websocket.send_command(serial, {
        "SetVolume": [channel, value]
    });
}

function sendSubVolume(serial, channel, value) {
    websocket.send_command(serial, {
        "SetSubMixVolume": [channel, value]
    });
}
