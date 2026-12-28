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

    // Set any 'Known' form values, default others.
    Utils.setFormValue(pluginSettings, document.querySelector("#set-faders-form"));

    // Get all the default filled fields and store them to settings.
    pluginSettings = Utils.getFormValue(document.querySelector("#set-faders-form"));
    $PI.setSettings(pluginSettings);
    updateDuplicateWarning();

    document.querySelector("#settings").classList.remove("hidden");

    // We're done, disconnect the websocket.
    websocket.disconnect();
}

document.querySelector("#set-faders-form").addEventListener('change', (e) => {
    pluginSettings = Utils.getFormValue(document.querySelector("#set-faders-form"));
    $PI.setSettings(pluginSettings);
    updateDuplicateWarning();
});

function updateDuplicateWarning() {
    // Only faders with a channel chosen count, 'unchanged' can't clash with anything.
    let channels = ["fader_a", "fader_b", "fader_c", "fader_d"]
        .map(fader => pluginSettings[fader])
        .filter(channel => channel !== undefined && channel !== "unchanged");

    let duplicates = new Set(channels).size !== channels.length;
    document.querySelector("#duplicate-channels").classList.toggle("hidden", !duplicates);
}
