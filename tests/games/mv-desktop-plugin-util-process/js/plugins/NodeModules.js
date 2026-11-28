const util = require("util");
const nodeProcess = require("process");
const check = (name, run) => {
    try {
        console.log(`${name} ${run()}`);
    } catch (error) {
        console.log(`${name} threw ${error.code || error.message}`);
    }
};
check("same process", () => nodeProcess === process && require("node:process") === process);
check("same util", () => require("node:util") === util);
check("format", () => util.format("%s has %d items %i %j %O %%", "list", "3", "4.5", { a: 1 }, [1]));
check("format extra", () => util.format("a", "b", 1, { c: "d" }));
check("format no string", () => util.format({ a: 1 }, 2));
check("inspect", () => util.inspect({ a: [1, "b"], "c-d": { e: null, f: undefined }, g: () => {} }));
check("inspect empty", () => util.inspect([{}, [], "", 1n, Symbol("s")]));
check("inspect depth", () => util.inspect({ a: { b: { c: { d: 1 } } }, e: [[[[1]]]] }));
check("inspect depth 0", () => util.inspect({ a: { b: 1 } }, { depth: 0 }));
check("format no values", () => `${util.format("%% %d")} ${util.format("%% %d %s", 1)}`);
check("inspect class", () => util.inspect(new (class Point { constructor() { this.x = 1; } })()));
check("inspect circular", () => {
    const list = { name: "x" };
    list.self = list;
    return util.inspect(list);
});
check("inspect getters", () =>
    util.inspect({ a: 1, get b() { throw new Error("ran"); }, set c(v) {}, get d() { return 1; }, set d(v) {} }),
);
check("inspect date", () => `${util.inspect(new Date(0))} ${util.inspect(new Date(NaN))}`);
check("inspect error", () => util.inspect(new TypeError("bad")).split("\n")[0]);
check("inherits", () => {
    function Base() {}
    Base.prototype.hello = () => "hello";
    function Child() {}
    util.inherits(Child, Base);
    return `${new Child().hello()} ${Child.super_ === Base}`;
});
check("deprecate", () => {
    const old = util.deprecate((x) => x * 2, "old is gone");
    return old(old(1));
});
check("text", () => new util.TextDecoder().decode(new util.TextEncoder().encode("ok")));
(async () => {
    const later = util.promisify((value, callback) => setTimeout(() => callback(null, value + 1)));
    console.log(`promisify ${await later(1)}`);
    const fails = util.promisify((callback) => callback(new Error("no")));
    await fails().catch((error) => console.log(`promisify error ${error.message}`));
    const custom = () => {};
    custom[util.promisify.custom] = () => Promise.resolve("custom");
    console.log(`promisify custom ${await util.promisify(custom)()}`);
})();
window.PluginTools = { start: () => console.log("plugin started") };
