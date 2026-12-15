const check = (name, run) => {
    try {
        console.log(`${name} ${run()}`);
    } catch (error) {
        console.log(`${name} threw ${error.code || error.message}`);
    }
};
check("starts", () => require("./js/libs/greenworks").initAPI());
check("same library", () => require("./js/libs/greenworks") === require("/JS/Libs/Greenworks.js"));
check("steam runs", () => require("./js/libs/greenworks").isSteamRunning());
check("game language", () => require("./js/libs/greenworks").getCurrentGameLanguage());
check("menu language", () => require("./js/libs/greenworks").getCurrentUILanguage());
check("init", () => require("./js/libs/greenworks").init());
check("listener", () => require("./js/libs/greenworks").on("game-overlay-activated", () => {}));
check("library that loads", () => require("./js/plain/greenworks").initAPI());
check("other library", () => require("./js/plain/broken"));
check("missing library", () => require("./greenworks"));
window.onload = () => requestAnimationFrame(() => {});
