// The parts of MV's Utils and WebAudio that the core patches. The game
// ships only .ogg sounds, and asks for the .m4a copy as MV does when
// the web view cannot play Ogg.
var Utils = { RPGMAKER_NAME: "MV" };

function WebAudio() {}
WebAudio.canPlayOgg = () => true;
WebAudio.prototype._readLoopComments = function () {
    console.log("read loop comments of an Ogg file");
};
WebAudio.prototype._readFourCharacters = function (array, index) {
    return String.fromCharCode(...array.subarray(index, index + 4));
};
WebAudio.prototype._readLittleEndian = function (array, index) {
    return array[index] + array[index + 1] * 0x100 + array[index + 2] * 0x10000 + array[index + 3] * 0x1000000;
};
WebAudio.prototype._readMetaData = function (array, index, size) {
    for (let i = index; i < index + size - 10; i++) {
        if (this._readFourCharacters(array, i) !== "LOOP") continue;
        let text = "";
        while (array[i] > 0) text += String.fromCharCode(array[i++]);
        if (/LOOPSTART=([0-9]+)/.test(text)) this._loopStart = parseInt(RegExp.$1);
        if (/LOOPLENGTH=([0-9]+)/.test(text)) this._loopLength = parseInt(RegExp.$1);
    }
};

const context = new AudioContext();

const load = async (name, decrypt) => {
    const response = await fetch(`audio/se/${name}`);
    let bytes = new Uint8Array(await response.arrayBuffer());
    if (decrypt) {
        // MV's Decrypter: drop the header, and XOR the first 16 bytes.
        const key = "00112233445566778899aabbccddeeff".match(/../g).map((hex) => parseInt(hex, 16));
        bytes = bytes.slice(16);
        for (let i = 0; i < 16; i++) bytes[i] ^= key[i];
    }
    const audio = new WebAudio();
    audio._readLoopComments(bytes);
    const buffer = await context.decodeAudioData(bytes.buffer);
    console.log(
        `${name}: ${response.headers.get("Content-Type")}, ${buffer.numberOfChannels} channels, ` +
            `${buffer.duration.toFixed(1)} s, loop ${audio._loopStart}+${audio._loopLength} at ${audio._sampleRate} Hz`
    );
};

window.onload = () =>
    requestAnimationFrame(async () => {
        console.log(`plays ogg: ${WebAudio.canPlayOgg()}`);
        try {
            await load("Tone.m4a", false);
            await load("Secret.rpgmvm", true);
        } catch (error) {
            console.log(`failed: ${error}`);
        }
        console.log(`missing: ${(await fetch("audio/se/None.m4a")).status}`);
    });
