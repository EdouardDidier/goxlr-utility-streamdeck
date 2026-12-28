// Encoder styling for channels that sit on a GoXLR fader: a background in the fader's colour, and the fader's icon.

// Key: JSON of [serial, fader, scribble], Value: data URL, or null while loading or after a failure
let faderIcons = {};
// Sources that have already been logged as working
let loggedFaderIconSources = {};
// Set once the icon file has failed, so the reason is logged a single time
let loggedFaderIconFileError = false;

function faderBackground(colour) {
    return "data:image/svg+xml;charset=utf8," + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100" viewBox="0 0 200 100"><defs><linearGradient id="f" x1="0" y1="8" x2="0" y2="91" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="${colour}" stop-opacity="0"/><stop offset=".4" stop-color="${colour}" stop-opacity=".13"/><stop offset=".75" stop-color="${colour}" stop-opacity=".25"/><stop offset="1" stop-color="${colour}" stop-opacity=".4"/></linearGradient><linearGradient id="s" x1="0" y1="8" x2="0" y2="91" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="${colour}" stop-opacity="0"/><stop offset=".9" stop-color="${colour}" stop-opacity=".5"/><stop offset="1" stop-color="${colour}"/></linearGradient><radialGradient id="g" cx="0" cy="0" r="1" gradientUnits="userSpaceOnUse" gradientTransform="translate(100 100) scale(95 14)"><stop offset="0" stop-color="${colour}" stop-opacity=".7"/><stop offset=".43" stop-color="${colour}" stop-opacity=".42"/><stop offset="1" stop-color="${colour}" stop-opacity="0"/></radialGradient><linearGradient id="l" x1="0" y1="0" x2="200" y2="0" gradientUnits="userSpaceOnUse"><stop offset=".1" stop-color="${colour}" stop-opacity="0"/><stop offset=".5" stop-color="${colour}"/><stop offset=".9" stop-color="${colour}" stop-opacity="0"/></linearGradient></defs><rect width="200" height="100" fill="#121212"/><rect y="84" width="200" height="16" fill="url(#g)"/><rect y="99" width="200" height="1" fill="url(#l)"/><rect x="5.5" y="8" width="189" height="83.5" rx="8" fill="#121212"/><rect x="5.5" y="8" width="189" height="83.5" rx="8" fill="url(#f)" stroke="url(#s)"/></svg>`);
}

// Returns the fader a channel sits on, with its top and bottom colours and scribble, or undefined if it is on no fader.
// The colours are "#rrggbb", or undefined when the fader has no colour set.
function findFaderStyle(serial, channel) {
    if (channel === undefined || status === undefined || status.mixers[serial] === undefined) {
        return undefined;
    }

    let mixer = status.mixers[serial];
    for (let fader of Object.keys(mixer.fader_status)) {
        if (mixer.fader_status[fader].channel === channel) {
            let colours = mixer.lighting?.faders?.[fader]?.colours;

            return {
                fader: fader,
                top: colours?.colour_one ? "#" + colours.colour_one : undefined,
                bottom: colours?.colour_two ? "#" + colours.colour_two : undefined,
                scribble: mixer.fader_status[fader].scribble,
            };
        }
    }

    return undefined;
}

// Feedback for the background and icon parts of the encoder layout. The settings are the encoder's action settings,
// and missing ones use the defaults: the bottom colour, and the fader icon.
function encoderStyleFeedback(serial, channel, settings) {
    let style = findFaderStyle(serial, channel);
    let placement = settings?.fader_background;
    let showLogo = (settings?.fader_icon === "logo");

    let colour = undefined;
    if (placement === "top") {
        colour = style?.top;
    } else if (placement !== "none") {
        colour = style?.bottom;
    }

    // With the logo there is no fader icon to load.
    let icon = (style !== undefined && !showLogo) ? getFaderIcon(serial, style.fader, style.scribble) : undefined;

    return {
        background: (colour !== undefined) ? {value: faderBackground(colour), opacity: 1} : {opacity: 0},
        fader_icon: icon ? {value: icon, opacity: 1} : {opacity: 0},
        icon: {opacity: icon ? 0 : 1},
    };
}

// Returns the fader icon as a data URL, or null while it is loading or after a failure.
function getFaderIcon(serial, fader, scribble) {
    if (!scribble?.file_name) {
        return undefined;
    }

    let key = JSON.stringify([serial, fader, scribble]);
    if (faderIcons[key] === undefined) {
        // A load that finishes after the cache was cleared must not write into the new cache.
        let cache = faderIcons;
        cache[key] = null;
        loadFaderIcon(serial, fader, scribble).then((dataUrl) => {
            if (faderIcons !== cache) {
                return;
            }
            cache[key] = dataUrl;
            encoderVolumeMonitorExternalStateChange();
        }).catch((e) => {
            $SD.logMessage(`Failed to load the icon for fader ${fader}: ${e}`);
        });
    }

    return faderIcons[key];
}

function clearFaderIcons() {
    faderIcons = {};
}

function logFaderIconSource(source) {
    if (!loggedFaderIconSources[source]) {
        loggedFaderIconSources[source] = true;
        $SD.logMessage(`Fader icons are loading from ${source}`);
    }
}

// Tries the icon file on disk first (the sharp original), then the fader screen from the utility.
async function loadFaderIcon(serial, fader, scribble) {
    try {
        let icon = await loadIconFromFile(scribble);
        logFaderIconSource("the icon file");
        return icon;
    } catch (e) {
        // Log the reason once, so we can see why the fallback is used
        if (!loggedFaderIconFileError) {
            loggedFaderIconFileError = true;
            $SD.logMessage(`Icon file unavailable, using the fader screen: ${e}`);
        }
    }

    let icon = await loadIconFromScreen(serial, fader, scribble);
    logFaderIconSource("the fader screen");
    return icon;
}

// The icon file on the local disk, as a whole picture that is never inverted or stretched.
async function loadIconFromFile(scribble) {
    // fetch can't read file://, so this uses XMLHttpRequest.
    let directory = status.paths.icons_directory.replace(/\\/g, "/");
    let url = encodeURI("file:///" + directory + "/" + scribble.file_name);
    let blob = await new Promise((resolve, reject) => {
        let xhr = new XMLHttpRequest();
        xhr.open("GET", url);
        xhr.responseType = "blob";
        xhr.onload = () => {
            if ((xhr.status === 0 || xhr.status === 200) && xhr.response?.size > 0) {
                resolve(xhr.response);
            } else {
                reject(new Error("Unable to read " + url));
            }
        };
        xhr.onerror = () => reject(new Error("Unable to read " + url));
        xhr.send();
    });

    let bitmap = await createImageBitmap(blob);
    return drawFaderIcon(bitmap, {x: 0, y: 0, w: bitmap.width, h: bitmap.height}, false, 1);
}

// The fader screen from the utility, a 1-bit 128x64 image with the icon in the middle.
async function loadIconFromScreen(serial, fader, scribble) {
    // The bottom text takes the lower part of the screen when present.
    let area = {x: 30, y: 3, w: 74, h: scribble.bottom_text ? 41 : 60};

    let base = websocket.get_address().replace(/^ws:\/\//, "http://").replace(/\/api\/websocket$/, "");
    let response = await fetch(base + "/files/scribble/" + serial + "/" + fader + ".png?" + Date.now());
    if (!response.ok) {
        throw new Error("HTTP " + response.status);
    }

    let bitmap = await createImageBitmap(await response.blob());
    // The daemon stretched the screen icon 20% horizontally.
    return drawFaderIcon(bitmap, area, scribble.inverted, 1.2);
}

// Turns the dark parts of an area into a white icon, centred on a 96x96 canvas. Returns a data URL.
function drawFaderIcon(bitmap, area, inverted, stretch) {
    let source = document.createElement("canvas");
    source.width = area.w;
    source.height = area.h;
    let sourceContext = source.getContext("2d", {willReadFrequently: true});
    sourceContext.drawImage(bitmap, area.x, area.y, area.w, area.h, 0, 0, area.w, area.h);

    let pixels = sourceContext.getImageData(0, 0, area.w, area.h);
    let data = pixels.data;

    // Dark pixels are the drawn ones, every pixel becomes white with that strength as its alpha.
    for (let i = 0; i < data.length; i += 4) {
        let luma = (data[i] * 299 + data[i + 1] * 587 + data[i + 2] * 114) / 1000;
        let alpha = data[i + 3] * (255 - luma) / 255;
        if (inverted) {
            alpha = 255 - alpha;
        }
        data[i] = 255;
        data[i + 1] = 255;
        data[i + 2] = 255;
        data[i + 3] = alpha;
    }

    let processed = document.createElement("canvas");
    processed.width = area.w;
    processed.height = area.h;
    processed.getContext("2d").putImageData(pixels, 0, 0);

    // Find the box around the visible pixels.
    let minX = area.w, minY = area.h, maxX = -1, maxY = -1;
    for (let y = 0; y < area.h; y++) {
        for (let x = 0; x < area.w; x++) {
            if (data[(y * area.w + x) * 4 + 3] > 40) {
                minX = Math.min(minX, x);
                minY = Math.min(minY, y);
                maxX = Math.max(maxX, x);
                maxY = Math.max(maxY, y);
            }
        }
    }
    if (maxX < 0) {
        throw new Error("No visible pixels in the fader icon");
    }

    // Undo the stretch, then scale the box to fit 88x88 while keeping its proportions.
    let boxW = maxX - minX + 1;
    let boxH = maxY - minY + 1;
    let correctedW = boxW / stretch;
    let scale = Math.min(88 / correctedW, 88 / boxH);
    let drawW = correctedW * scale;
    let drawH = boxH * scale;

    let output = document.createElement("canvas");
    output.width = 96;
    output.height = 96;
    let outputContext = output.getContext("2d");
    outputContext.imageSmoothingQuality = "high";
    outputContext.drawImage(processed, minX, minY, boxW, boxH, (96 - drawW) / 2, (96 - drawH) / 2, drawW, drawH);
    return output.toDataURL();
}
