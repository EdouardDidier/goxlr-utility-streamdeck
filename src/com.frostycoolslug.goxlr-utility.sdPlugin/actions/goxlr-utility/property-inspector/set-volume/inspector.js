/// <reference path="../../../libs/js/property-inspector.js" />
/// <reference path="../../../libs/js/utils.js" />

const websocket = new Websocket();
let pluginSettings;

/**
 * This is called once we've had our handoff from the setup code, ensuring everything is good!
 * setup will leave the websocket open for us, so we can do our thing.
 */
function runPlugin() {
    // Show the refresh button..
    document.querySelector("#refresh").classList.remove("hidden");

    // Populate the Mixers
    let mixers = [];
    for (let serial in device.mixers) {
        mixers.push(serial);
    }

    if (mixers.length === 0) {
        document.querySelector("#no-mixers").classList.remove("hidden");
        return;
    }

    let serialList = document.querySelector("#mixers");
    while (serialList.hasChildNodes()) {
        serialList.removeChild(serialList.firstChild);
    }

    // Populate the mixer input..
    for (let mixer of mixers) {
        let element = document.createElement("option");
        element.text = mixer;
        element.value = mixer;
        serialList.add(element);
    }

    serialList.disabled = false;
    if (mixers.length > 1) {
        document.querySelector("#mixer").classList.remove("hidden");
    }

    document.querySelector("#settings").classList.remove("hidden");

    // Set any 'Known' form values, default others.
    Utils.setFormValue(pluginSettings, document.querySelector("#volume-form"))

    loadSettings();


    // Get all the default filled fields and store them to settings.
    pluginSettings = Utils.getFormValue(document.querySelector("#volume-form"));
    $PI.setSettings(pluginSettings);

    // We're done, disconnect the websocket.
    websocket.disconnect();
}

function loadSettings() {
    let current_mixer = document.querySelector("#mixers").value;

    if (device.mixers[current_mixer] === undefined) {
        return;
    }

    if (actionController !== "Encoder") {
        // We're attached to a button, so pop up things relevant..
        document.querySelector("#mode").classList.remove("hidden");
        document.querySelector("#volume-wrapper").classList.remove("hidden");
    } else {
        document.querySelector("#encoder-actions").classList.remove("hidden");
        document.querySelector("#encoder-target").classList.remove("hidden");
    }

    let submix_supported = device.mixers[current_mixer].levels.submix_supported === true;
    let submix_enabled = (device.mixers[current_mixer].levels.submix !== null);

    if (submix_supported && submix_enabled) {
        document.querySelector("#micMonitor").remove();
        document.querySelector("#submix").classList.remove("hidden");
    }
    updateChannelRows();


    let volume = document.querySelector("#volume").value;
    document.querySelector("#volume-value").innerHTML = `${volume}%`;
}

// Only encoders can follow a fader, a keypad always uses its channel.
function isFaderTarget() {
    return actionController === "Encoder" && document.querySelector("#target").value === "fader";
}

// Shows the channel row for the selected mix. An encoder following a fader gets its channel from the fader,
// so both channel rows are hidden and the Fader row is shown instead.
function updateChannelRows() {
    let current_mixer = device.mixers[document.querySelector("#mixers").value];
    let submix_active = current_mixer !== undefined && current_mixer.levels.submix_supported === true && current_mixer.levels.submix !== null;
    let mix = document.querySelector("#mix").value;
    let fader = isFaderTarget();

    document.querySelector("#mix-a").classList.toggle("hidden", fader || (submix_active && mix !== "A"));
    document.querySelector("#mix-b").classList.toggle("hidden", fader || !submix_active || mix !== "B");
    document.querySelector("#fader-row").classList.toggle("hidden", !fader);
}

document.querySelector("#mixers").addEventListener('change', (e) => {
    loadSettings();

    pluginSettings = Utils.getFormValue(document.querySelector("#volume-form"));
    $PI.setSettings(pluginSettings);
});

document.querySelector("#mode").addEventListener('change', (e) => {
    pluginSettings = Utils.getFormValue(document.querySelector("#volume-form"));
    $PI.setSettings(pluginSettings);
});

document.querySelector("#press_action").addEventListener('change', (e) => {
    pluginSettings = Utils.getFormValue(document.querySelector("#volume-form"));
    $PI.setSettings(pluginSettings);
});

document.querySelector("#touch_action").addEventListener('change', (e) => {
    pluginSettings = Utils.getFormValue(document.querySelector("#volume-form"));
    $PI.setSettings(pluginSettings);
});

document.querySelector("#fader_background").addEventListener('change', (e) => {
    pluginSettings = Utils.getFormValue(document.querySelector("#volume-form"));
    $PI.setSettings(pluginSettings);
});

document.querySelector("#fader_icon").addEventListener('change', (e) => {
    pluginSettings = Utils.getFormValue(document.querySelector("#volume-form"));
    $PI.setSettings(pluginSettings);
});

document.querySelector("#channel").addEventListener('change', (e) => {
    // When the channel is changed, change the subchannel if applicable..
    let value = e.target.value;
    if (value !== "Line Out" && value !== "Headphones" && value !== "Mic Monitor") {
        document.querySelector("#sub-channel").value = e.target.value;
    }

    pluginSettings = Utils.getFormValue(document.querySelector("#volume-form"));
    $PI.setSettings(pluginSettings);
});
document.querySelector("#sub-channel").addEventListener('change', (e) => {
    // When the Sub Channel is changed, also change the main channel
    document.querySelector("#channel").value = e.target.value;

    pluginSettings = Utils.getFormValue(document.querySelector("#volume-form"));
    $PI.setSettings(pluginSettings);
});

document.querySelector("#mix").addEventListener('change', (e) => {
    updateChannelRows();

    pluginSettings = Utils.getFormValue(document.querySelector("#volume-form"));
    $PI.setSettings(pluginSettings);
});

document.querySelector("#target").addEventListener('change', (e) => {
    updateChannelRows();

    pluginSettings = Utils.getFormValue(document.querySelector("#volume-form"));
    $PI.setSettings(pluginSettings);
});

document.querySelector("#fader").addEventListener('change', (e) => {
    pluginSettings = Utils.getFormValue(document.querySelector("#volume-form"));
    $PI.setSettings(pluginSettings);
});

document.querySelector("#volume").addEventListener('change', (e) => {
    document.querySelector("#volume-value").innerHTML = `${e.target.value}%`;

    pluginSettings = Utils.getFormValue(document.querySelector("#volume-form"));
    $PI.setSettings(pluginSettings);
});
