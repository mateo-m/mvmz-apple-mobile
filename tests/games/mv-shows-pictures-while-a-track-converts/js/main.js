// Long.ogg is 60 seconds of silence, so it takes much longer to convert
// than a picture takes to load. MV asks for its .m4a copy.
const load = (url, signal) => fetch(url, { signal }).then((response) => response.arrayBuffer());

window.onload = async () => {
    const done = [];
    const tracks = [1, 2, 3, 4].map((n) => load(`audio/bgm/Long.m4a?${n}`).then(() => done.push("track")));
    await Promise.all([...tracks, load("img/pictures/Red.png").then(() => done.push("picture"))]);
    console.log(`the picture came before the last track: ${done.at(-1) === "track"}`);

    // The picture shows that the core has the request for the track.
    const stop = new AbortController();
    const stopped = load("audio/bgm/Long.m4a", stop.signal).catch((error) => error.name);
    await load("img/pictures/Red.png");
    stop.abort();
    console.log(`stopped track: ${await stopped}`);
    const next = await fetch("audio/bgm/Long.m4a");
    console.log(`next track: ${next.status}, ${(await next.arrayBuffer()).byteLength} bytes`);

    load("audio/bgm/Long.m4a").catch(() => {});
    await load("img/pictures/Red.png");
    console.log("the page closes during a conversion");
};
