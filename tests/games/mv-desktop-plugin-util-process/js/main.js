// MV's PluginManager.setup adds the plugin scripts. They run after main.js.
for (const plugin of $plugins) {
    const script = document.createElement("script");
    script.src = `js/plugins/${plugin.name}.js`;
    document.body.appendChild(script);
}
window.onload = () => {
    PluginTools.start();
    requestAnimationFrame(() => {});
};
