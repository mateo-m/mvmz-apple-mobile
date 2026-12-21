// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 Mateo M. Additional terms apply: see ADDITIONAL-TERMS.md.

// Runs in the game page before the game's own scripts.
//
// RPG Maker MV and MZ games ship for NW.js, a desktop browser with
// Node.js inside. The engine checks for `require` and `process` to know
// it runs there, and then keeps its saves as files next to the game.
// This script gives the page those names, so the saves go to the game
// folder here too. The fs calls become synchronous requests to the
// core's file server (MvmzFileServer.m), because the engine reads and
// writes saves without waiting.
//
// It also answers the calls that mvmz_core.m makes through
// window.__mvmz.
(() => {
    "use strict";

    const settings = window.__mvmzSettings;
    const post = (message) => window.webkit.messageHandlers.mvmz.postMessage(message);
    const origin = location.protocol + "//" + location.host;

    // MARK: path

    const normalize = (p) => {
        const parts = [];
        for (const part of p.split("/")) {
            if (part === "..") parts.pop();
            else if (part && part !== ".") parts.push(part);
        }
        const tail = p.endsWith("/") && parts.length ? "/" : "";
        return (p.startsWith("/") ? "/" : "") + parts.join("/") + tail || ".";
    };
    const path = {
        sep: "/",
        delimiter: ":",
        normalize,
        join: (...parts) => normalize(parts.filter(Boolean).join("/")),
        resolve: (...parts) => {
            let out = process.cwd();
            for (const part of parts) out = part.startsWith("/") ? part : out + "/" + part;
            return normalize(out).replace(/(.)\/$/, "$1");
        },
        isAbsolute: (p) => p.startsWith("/"),
        relative: (from, to) => {
            const a = path.resolve(from).split("/").filter(Boolean);
            const b = path.resolve(to).split("/").filter(Boolean);
            let i = 0;
            while (i < a.length && i < b.length && a[i] === b[i]) i++;
            return [...a.slice(i).map(() => ".."), ...b.slice(i)].join("/");
        },
        dirname: (p) => {
            const trimmed = p.replace(/\/+$/, "");
            const i = trimmed.lastIndexOf("/");
            return i < 0 ? "." : i === 0 ? "/" : trimmed.slice(0, i);
        },
        basename: (p, ext) => {
            const base = p.replace(/\/+$/, "").split("/").pop();
            return ext && base.endsWith(ext) ? base.slice(0, -ext.length) : base;
        },
        extname: (p) => {
            const base = path.basename(p);
            const i = base.lastIndexOf(".");
            return i > 0 ? base.slice(i) : "";
        },
    };
    path.posix = path;

    // MARK: fs

    // Node's fs also takes a file URL. Here the URLs that pathToFileURL
    // makes are on the core's own address, so only those are file URLs.
    const pathOf = (p) => {
        if (!(p instanceof URL)) return String(p);
        if (p.protocol + "//" + p.host !== origin) {
            const error = new TypeError(`The URL must be of scheme file: ${p.href}`);
            error.code = "ERR_INVALID_URL_SCHEME";
            throw error;
        }
        return decodeURIComponent(p.pathname);
    };

    // "/" is the game folder.
    const urlFor = (p) =>
        origin + path.resolve(pathOf(p)).split("/").map(encodeURIComponent).join("/");

    const send = (method, p, body, binary, headers = {}) => {
        const xhr = new XMLHttpRequest();
        xhr.open(method, urlFor(p), false);
        if (binary) xhr.overrideMimeType("text/plain; charset=x-user-defined");
        for (const [name, value] of Object.entries(headers)) xhr.setRequestHeader(name, value);
        xhr.send(body);
        return xhr;
    };

    const fsError = (code, op, p, detail = "") =>
        Object.assign(new Error(`${code}: ${op} '${p}'${detail}`), { code });

    const fail = (xhr, op, p) => {
        throw fsError(xhr.status === 404 ? "ENOENT" : "EIO", op, p, ` (${xhr.status} ${xhr.responseText})`);
    };

    const ok = (xhr, op, p) => {
        if (xhr.status >= 300) fail(xhr, op, p);
        return xhr;
    };

    const stat = (p) => {
        const xhr = ok(send("HEAD", p), "stat", p);
        const directory = xhr.getResponseHeader("X-Mvmz-Kind") === "directory";
        const mtime = new Date(Number(xhr.getResponseHeader("X-Mvmz-Mtime")) || 0);
        return {
            size: Number(xhr.getResponseHeader("Content-Length")) || 0,
            mtime,
            mtimeMs: mtime.getTime(),
            isFile: () => !directory,
            isDirectory: () => directory,
            isSymbolicLink: () => false,
        };
    };

    const fs = {
        existsSync: (p) => send("HEAD", p).status === 200,
        statSync: stat,
        lstatSync: stat,
        realpathSync: (p) => {
            const xhr = ok(send("HEAD", p, null, false, { "X-Mvmz-Real-Path": "1" }), "realpath", p);
            return decodeURIComponent(xhr.getResponseHeader("X-Mvmz-Real-Path"));
        },
        readFileSync: (p, options) => {
            const encoding = typeof options === "string" ? options : options && options.encoding;
            const xhr = ok(send("GET", p, null, !encoding), "open", p);
            if (xhr.getResponseHeader("X-Mvmz-Kind") === "directory") throw fsError("EISDIR", "read", p);
            if (encoding) return xhr.responseText;
            const text = xhr.responseText;
            const bytes = new Uint8Array(text.length);
            for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i) & 0xff;
            return bytes;
        },
        writeFileSync: (p, data) => void ok(send("PUT", p, data), "open", p),
        copyFileSync: (from, to, mode = 0) => {
            if (mode) throw fsError("ENOTSUP", "copyfile", from, ` (mode ${mode})`);
            fs.writeFileSync(to, fs.readFileSync(from));
        },
        createWriteStream: (p, options) => {
            const settings = typeof options === "string" ? { encoding: options } : options || {};
            const unsupported = Object.entries({ flags: "w", start: 0 }).find(
                ([name, value]) => settings[name] != null && settings[name] !== value,
            );
            if (unsupported) throw fsError("ENOTSUP", "open", p, ` (${unsupported[0]} ${settings[unsupported[0]]})`);
            const chunks = [];
            const take = (args) => {
                const done = typeof args[args.length - 1] === "function" ? args.pop() : () => {};
                const [chunk, encoding = settings.encoding] = args;
                if (typeof chunk === "string") {
                    if (encoding && !/^utf-?8$/i.test(encoding)) {
                        throw fsError("ENOTSUP", "write", p, ` (encoding ${encoding})`);
                    }
                    chunks.push(new TextEncoder().encode(chunk));
                } else if (chunk != null) {
                    chunks.push(new Uint8Array(chunk));
                }
                return done;
            };
            return {
                write: (...args) => (take(args)(), true),
                end: (...args) => {
                    const done = take(args);
                    const bytes = new Uint8Array(chunks.reduce((size, part) => size + part.length, 0));
                    chunks.reduce((offset, part) => (bytes.set(part, offset), offset + part.length), 0);
                    fs.writeFileSync(p, bytes);
                    done();
                },
            };
        },
        unlinkSync: (p) => void ok(send("DELETE", p), "unlink", p),
        rmdirSync: (p) => void ok(send("DELETE", p), "rmdir", p),
        mkdirSync: (p) => void ok(send("MKCOL", p), "mkdir", p),
        readdirSync: (p, options) => {
            const entries = JSON.parse(ok(send("GET", p), "scandir", p).responseText);
            if (!(options && options.withFileTypes)) return entries.map((entry) => entry.name);
            return entries.map(({ name, kind }) => ({
                name,
                isFile: () => kind === "file",
                isDirectory: () => kind === "directory",
                isSymbolicLink: () => kind === "link",
            }));
        },
        renameSync: (from, to) => void ok(send("MOVE", from, null, false, { Destination: urlFor(to) }), "rename", from),
    };
    // Some plugins use the callback forms. They run the same requests
    // one turn later.
    for (const name of ["readFile", "writeFile", "unlink", "mkdir", "readdir", "stat", "rename", "rmdir"]) {
        fs[name] = (...args) => {
            const callback = typeof args[args.length - 1] === "function" ? args.pop() : () => {};
            setTimeout(() => {
                let result;
                try {
                    result = fs[name + "Sync"](...args);
                } catch (error) {
                    return callback(error);
                }
                callback(null, result);
            });
        };
    }
    fs.exists = (p, callback) => setTimeout(() => callback(fs.existsSync(p)));
    fs.promises = { access: async (p) => void ok(send("HEAD", p), "access", p) };
    // Node has no fs.promises.exists.
    for (const name of Object.keys(fs).filter((key) => key.endsWith("Sync") && key !== "existsSync")) {
        fs.promises[name.slice(0, -"Sync".length)] = async (...args) => fs[name](...args);
    }

    // MARK: crypto

    // Plugins hash files while they load, and WebCrypto can only hash
    // asynchronously.
    const K = new Int32Array([
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
        0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
        0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
        0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
        0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
        0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
        0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
    ]);

    const createSha256 = () => {
        const state = new Int32Array([
            0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
        ]);
        const w = new Int32Array(64);
        const tail = new Uint8Array(64);
        let filled = 0;
        let length = 0;

        const compress = (bytes, offset) => {
            for (let i = 0; i < 16; i++, offset += 4) {
                w[i] = (bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3];
            }
            for (let i = 16; i < 64; i++) {
                const x = w[i - 15];
                const y = w[i - 2];
                const s0 = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3);
                const s1 = ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10);
                w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
            }
            let a = state[0];
            let b = state[1];
            let c = state[2];
            let d = state[3];
            let e = state[4];
            let f = state[5];
            let g = state[6];
            let h = state[7];
            for (let i = 0; i < 64; i++) {
                const s1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
                const t1 = (h + s1 + ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0;
                const s0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
                const t2 = (s0 + ((a & b) ^ (a & c) ^ (b & c))) | 0;
                h = g;
                g = f;
                f = e;
                e = (d + t1) | 0;
                d = c;
                c = b;
                b = a;
                a = (t1 + t2) | 0;
            }
            state[0] += a;
            state[1] += b;
            state[2] += c;
            state[3] += d;
            state[4] += e;
            state[5] += f;
            state[6] += g;
            state[7] += h;
        };

        const update = (bytes) => {
            length += bytes.length;
            let i = 0;
            if (filled) {
                i = Math.min(64 - filled, bytes.length);
                tail.set(bytes.subarray(0, i), filled);
                filled += i;
                if (filled < 64) return;
                compress(tail, 0);
            }
            for (; i + 64 <= bytes.length; i += 64) compress(bytes, i);
            tail.set(bytes.subarray(i));
            filled = bytes.length - i;
        };

        const digest = () => {
            const padding = new Uint8Array((filled < 56 ? 64 : 128) - filled);
            padding[0] = 0x80;
            const view = new DataView(padding.buffer);
            view.setUint32(padding.length - 8, Math.floor(length / 2 ** 29));
            view.setUint32(padding.length - 4, (length * 8) >>> 0);
            update(padding);
            const result = new Uint8Array(32);
            state.forEach((x, i) => new DataView(result.buffer).setInt32(i * 4, x));
            return result;
        };

        return { update, digest };
    };

    const bytesOf = (data, encoding) => {
        if (typeof data === "string") {
            if (encoding === undefined || /^utf-?8$/i.test(encoding)) return new TextEncoder().encode(data);
            throw new Error(`Hash input encoding not supported: ${encoding}`);
        }
        if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
        const error = new TypeError("The data argument must be a string, a Buffer, a TypedArray, or a DataView");
        error.code = "ERR_INVALID_ARG_TYPE";
        throw error;
    };

    const crypto = {
        createHash: (algorithm) => {
            if (String(algorithm).toLowerCase() !== "sha256") {
                throw new Error(`Digest method not supported: ${algorithm}`);
            }
            const sha256 = createSha256();
            let finished = false;
            const checkOpen = () => {
                if (!finished) return;
                const error = new Error("Digest already called");
                error.code = "ERR_CRYPTO_HASH_FINALIZED";
                throw error;
            };
            const hash = {
                update: (data, encoding) => {
                    checkOpen();
                    sha256.update(bytesOf(data, encoding));
                    return hash;
                },
                digest: (encoding) => {
                    checkOpen();
                    if (encoding !== "hex") throw new Error(`Digest encoding not supported: ${encoding}`);
                    finished = true;
                    return Array.from(sha256.digest(), (x) => x.toString(16).padStart(2, "0")).join("");
                },
            };
            return hash;
        },
    };

    // MARK: util

    const inspect = (value, options = {}) => {
        const depth = options.depth === undefined ? 2 : (options.depth ?? Infinity);
        const parents = [];
        const show = (value, level) => {
            if (typeof value === "string") return `'${value.replace(/[\\']/g, "\\$&")}'`;
            if (typeof value === "bigint") return `${value}n`;
            if (typeof value === "symbol") return value.toString();
            if (typeof value === "function") return `[Function: ${value.name || "(anonymous)"}]`;
            if (value === null || typeof value !== "object") return String(value);
            // The WebKit stack has no line with the name and the message.
            if (value instanceof Error) return value.stack ? `${value}\n${value.stack}` : String(value);
            if (value instanceof Date) return Number.isNaN(value.getTime()) ? "Invalid Date" : value.toISOString();
            if (value instanceof RegExp) return String(value);
            if (parents.includes(value)) return "[Circular]";
            const isArray = Array.isArray(value);
            if (level > depth) return isArray ? "[Array]" : "[Object]";
            parents.push(value);
            const parts = isArray
                ? value.map((item) => show(item, level + 1))
                : Object.keys(value).map((key) => {
                      const label = /^[A-Za-z_$][\w$]*$/.test(key) ? key : show(key);
                      return `${label}: ${showProperty(value, key, level + 1)}`;
                  });
            parents.pop();
            const name = value.constructor?.name;
            const prefix = isArray || !name || name === "Object" ? "" : `${name} `;
            const [open, close] = isArray ? ["[", "]"] : ["{", "}"];
            return prefix + (parts.length ? `${open} ${parts.join(", ")} ${close}` : open + close);
        };
        const showProperty = (object, key, level) => {
            const { get, set, value } = Object.getOwnPropertyDescriptor(object, key);
            if (get) return set ? "[Getter/Setter]" : "[Getter]";
            if (set) return "[Setter]";
            return show(value, level);
        };
        return show(value, 0);
    };
    const showArgument = (arg) => (typeof arg === "string" ? arg : inspect(arg));
    const toJson = (arg) => {
        try {
            return JSON.stringify(arg);
        } catch {
            return "[Circular]";
        }
    };
    const placeholders = {
        s: showArgument,
        d: (arg) => String(Number(arg)),
        i: (arg) => String(parseInt(arg)),
        f: (arg) => String(parseFloat(arg)),
        j: toJson,
        o: inspect,
        O: inspect,
    };
    const format = (...args) => {
        if (typeof args[0] !== "string") return args.map(showArgument).join(" ");
        if (args.length === 1) return args[0];
        let next = 1;
        const text = args[0].replace(/%[sdifjoO%]/g, (token) => {
            if (token === "%%") return "%";
            if (next >= args.length) return token;
            return placeholders[token[1]](args[next++]);
        });
        return [text, ...args.slice(next).map(showArgument)].join(" ");
    };
    const promisifyCustom = Symbol.for("nodejs.util.promisify.custom");
    const promisify = (fn) =>
        fn[promisifyCustom] ??
        function (...args) {
            return new Promise((resolve, reject) =>
                fn.call(this, ...args, (error, value) => (error ? reject(error) : resolve(value))),
            );
        };
    promisify.custom = promisifyCustom;
    const util = {
        format,
        inspect,
        promisify,
        inherits: (ctor, superCtor) => {
            ctor.super_ = superCtor;
            Object.setPrototypeOf(ctor.prototype, superCtor.prototype);
        },
        deprecate: (fn, message) => {
            let warned = false;
            return function (...args) {
                if (!warned) console.warn(`DeprecationWarning: ${message}`);
                warned = true;
                return fn.apply(this, args);
            };
        },
        TextEncoder,
        TextDecoder,
    };

    // MARK: NW.js

    const exit = () => post({ type: "exit" });
    const noop = () => {};
    const withNoops = (known) => new Proxy(known, { get: (target, key) => (key in target ? target[key] : noop) });
    // A plugin can call any window method (maximize, setResizable, ...).
    // None of them mean anything in a phone app.
    const nwWindow = withNoops({});
    const nwApp = { argv: [], manifest: {}, quit: exit, closeAllWindows: exit };
    const nwGui = { App: nwApp, Window: { get: () => nwWindow }, Menu: class { createMacBuiltin() {} } };
    // A desktop release of MV or MZ runs on Windows or macOS, and a plugin
    // can stop the game on any other platform. Plugins keep their own saves
    // in the home folder, and the app keeps the saves of a game over an
    // update or a restore only in its save folder. A device check plugin
    // keeps the kernel release in each save and compares it on load, so
    // the release stays the same over iOS updates.
    const os = {
        platform: () => "darwin",
        release: () => "24.0.0",
        homedir: () => "/save",
        tmpdir: () => "/",
        EOL: "\n",
    };
    // Plugins turn file paths into file URLs to load game files. Here the
    // core serves those files, so the URLs use the core's scheme.
    const url = {
        pathToFileURL: (p) => {
            const href = urlFor(p);
            return new URL(String(p).endsWith("/") && !href.endsWith("/") ? href + "/" : href);
        },
    };
    // MZ's main.js stops with an error when this path starts with
    // /private/var, so it must stay relative to the game folder.
    const process = {
        platform: os.platform(),
        env: {},
        argv: [],
        versions: {},
        cwd: () => "/",
        exit,
        on: noop,
        mainModule: { filename: "/index.html" },
    };

    // MARK: child_process

    // An app on iOS cannot start a process. Each call fails with ENOENT,
    // as in Node when the program is missing, and a failure that no
    // listener takes is dropped, so the game goes on.
    const spawnError = (file) =>
        Object.assign(new Error(`spawn ${file} ENOENT`), { code: "ENOENT", syscall: `spawn ${file}`, path: file });
    const failedChild = (file, callback) => {
        const error = spawnError(file);
        const listeners = { error: [], close: [] };
        const child = { on: (event, listener) => (listeners[event]?.push(listener), child) };
        child.once = child.on;
        setTimeout(() => {
            callback?.(error, "", "");
            listeners.error.forEach((listener) => listener(error));
            listeners.close.forEach((listener) => listener(-2, null));
        });
        return child;
    };
    const lastCallback = (args) => (typeof args.at(-1) === "function" ? args.at(-1) : undefined);
    const childProcess = {
        exec: (command, ...args) => failedChild(command, lastCallback(args)),
        execFile: (file, ...args) => failedChild(file, lastCallback(args)),
        spawn: (file) => failedChild(file),
        execSync: (command) => {
            throw spawnError(command);
        },
        execFileSync: (file) => {
            throw spawnError(file);
        },
        spawnSync: (file) => ({ error: spawnError(file), status: null, signal: null, output: null, pid: 0 }),
    };

    // MARK: greenworks

    // Takes the place of a greenworks.js that fails to load, as it does when
    // it needs its native module. This one answers as on a PC where Steam is
    // not running. A plugin can still ask for the language, or call any other
    // Steam function. Those others do nothing.
    const greenworks = withNoops({
        initAPI: () => false,
        isSteamRunning: () => false,
        getCurrentGameLanguage: () => "english",
        getCurrentUILanguage: () => "english",
        init: () => {
            throw new Error("Steam initialization failed. Steam is not running.");
        },
    });

    const modules = {
        fs,
        "fs/promises": fs.promises,
        path,
        os,
        url,
        crypto,
        util,
        process,
        child_process: childProcess,
        "nw.gui": nwGui,
    };

    // Plugins also load CommonJS files of the game folder.
    const loaded = new Map();
    // A repeat require skips the file server calls of the lookup.
    const realPaths = new Map();
    const isFile = (p) => {
        try {
            return fs.statSync(p).isFile();
        } catch {
            return false;
        }
    };
    const findReal = (name, file) => {
        const found = file && [file, `${file}.js`, `${file}.json`].find(isFile);
        if (!found) {
            const error = new Error(`Cannot find module '${name}'`);
            error.code = "MODULE_NOT_FOUND";
            throw error;
        }
        // The file server finds a file whose name has other capitals, so
        // only the real path names one file.
        return fs.realpathSync(found);
    };
    const requireFrom = (folder) => (name) => {
        const found = modules[name.replace(/^node:/, "")];
        if (found) return found;
        const file = /^\.{0,2}\//.test(name) ? path.resolve(folder, name) : null;
        if (!realPaths.has(file)) realPaths.set(file, findReal(name, file));
        const real = realPaths.get(file);
        if (!loaded.has(real)) {
            const source = fs.readFileSync(real, "utf8");
            const module = { exports: {} };
            loaded.set(real, module);
            const dirname = path.dirname(real);
            try {
                if (real.toLowerCase().endsWith(".json")) {
                    module.exports = JSON.parse(source);
                } else {
                    // Node skips a first "#!" line, but a Function body cannot hold one.
                    const body = source.replace(/^#!.*/, "");
                    new Function("module", "exports", "require", "__filename", "__dirname", body).call(
                        module.exports,
                        module,
                        module.exports,
                        requireFrom(dirname),
                        real,
                        dirname,
                    );
                }
            } catch (error) {
                if (path.basename(real).toLowerCase() === "greenworks.js") {
                    post({ type: "log", text: `${real} did not load: ${error}`.toWellFormed() });
                    module.exports = greenworks;
                } else {
                    // As in Node, the next require of a file that failed runs it again.
                    loaded.delete(real);
                    throw error;
                }
            }
        }
        return loaded.get(real).exports;
    };

    window.nw = nwGui;
    window.require = requireFrom("/");
    window.process = process;
    window.chrome = Object.assign(window.chrome || {}, { runtime: { reload: () => location.reload() } });
    window.close = exit;

    // The host reads the controllers itself and sends them as keys. The
    // engine would read them a second time through this API.
    navigator.getGamepads = () => [];

    // MZ updates the game only while the page has focus. The app window
    // keeps the focus, and the app pauses the game when it goes away.
    Document.prototype.hasFocus = () => true;

    // MARK: video

    // Games and plugins make their videos with document.createElement,
    // often through PIXI, and keep them out of the page.
    //
    // On an iPhone, a video without playsinline plays in the full-screen
    // player of iOS, over the game.
    //
    // iOS loads only the metadata of a video that does not play, also
    // with preload "auto". A game that waits for "canplay" before it
    // plays the video then waits forever. A muted play loads the video,
    // and the pause after it stops the video again, unless the game
    // played it in the meantime. The sound comes back either way.
    const createElement = Document.prototype.createElement;
    const gamePlayed = new WeakSet();
    const priming = new WeakSet();
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
        if (priming.has(this)) gamePlayed.add(this);
        return play.apply(this, arguments);
    };
    const loadVideo = (video) => {
        if (video.preload !== "auto" || !video.paused || priming.has(video)) return;
        if (video.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA) return;
        priming.add(video);
        gamePlayed.delete(video);
        const muted = video.muted;
        video.muted = true;
        const done = () => {
            priming.delete(video);
            if (!gamePlayed.has(video)) video.pause();
            video.muted = muted;
        };
        play.call(video).then(done, done);
    };
    Document.prototype.createElement = function (name) {
        const element = createElement.apply(this, arguments);
        if (element instanceof HTMLVideoElement) {
            element.playsInline = true;
            // WebKit fires "suspend" when it stops loading.
            element.addEventListener("suspend", () => loadVideo(element));
        }
        return element;
    };

    // MARK: frames, pause, and speed

    const nativeRequestFrame = window.requestAnimationFrame.bind(window);
    const waiting = new Map();
    let nextId = 1;
    let scheduled = false;
    let paused = false;
    let reportFrame = true;
    let frameShown = false;
    let frames = 0;
    let speed = settings.speed;
    let speedApplied = false;
    let size = "";

    const applySpeed = () => {
        if (typeof SceneManager === "undefined") return;
        if (SceneManager.determineRepeatNumber) {
            // MZ runs as many updates as this says for each frame.
            if (!speedApplied) {
                const repeat = SceneManager.determineRepeatNumber;
                SceneManager.determineRepeatNumber = function (deltaTime) {
                    return repeat.call(this, deltaTime) * speed;
                };
            }
        } else {
            // MV runs one update for each _deltaTime seconds of real time.
            SceneManager._deltaTime = 1 / 60 / speed;
        }
        speedApplied = true;
    };

    // WebKit before iOS 18.4 cannot decode Ogg, and the simulator says
    // that it can, then fails. So MV always asks for the .m4a copy of a
    // sound, and the file server turns the .ogg file into a WAV when
    // the game has no .m4a copy. MV reads the loop points of a sound
    // from its Ogg or MP4 tags, and the WAV has them as strings in its
    // "vcmt" chunk.
    const useM4aForMV = () => {
        if (typeof WebAudio === "undefined") return;
        WebAudio.canPlayOgg = () => false;
        const readLoopComments = WebAudio.prototype._readLoopComments;
        WebAudio.prototype._readLoopComments = function (array) {
            if (this._readFourCharacters(array, 0) !== "RIFF") return readLoopComments.call(this, array);
            for (let index = 12; index + 8 <= array.length; ) {
                const name = this._readFourCharacters(array, index);
                const size = this._readLittleEndian(array, index + 4);
                if (name === "fmt ") this._sampleRate = this._readLittleEndian(array, index + 12);
                // _readMetaData stops 10 bytes before the end it gets.
                if (name === "vcmt") this._readMetaData(array, index + 8, size + 10);
                if (name === "data") break;
                index += 8 + size + (size & 1);
            }
        };
    };

    const runFrame = (time) => {
        scheduled = false;
        if (paused) return;
        const callbacks = [...waiting.values()];
        waiting.clear();
        if (!speedApplied) {
            // The simulator says that it plays Ogg, then fails to decode
            // it. Without Ogg, MZ uses its own decoder.
            if (settings.simulator && typeof Utils !== "undefined") Utils.canPlayOgg = () => false;
            if (typeof Utils !== "undefined" && Utils.RPGMAKER_NAME === "MV") useM4aForMV();
            applySpeed();
        }
        for (const callback of callbacks) callback(time);
        frames++;
        if (reportFrame && !bootReported && callbacks.length) {
            reportFrame = false;
            frameShown = true;
            post({ type: "frame" });
        }
        // A game or a plugin can change the resolution from any script,
        // and no event reports it.
        if (typeof Graphics !== "undefined" && Graphics.width) {
            const next = Graphics.width + "x" + Graphics.height;
            if (next !== size) {
                size = next;
                post({ type: "size", width: Graphics.width, height: Graphics.height });
            }
        }
        keepResumePoint(time);
    };

    const schedule = () => {
        if (!scheduled && !paused && waiting.size) {
            scheduled = true;
            nativeRequestFrame(runFrame);
        }
    };

    window.requestAnimationFrame = (callback) => {
        const id = nextId++;
        waiting.set(id, callback);
        schedule();
        return id;
    };
    window.cancelAnimationFrame = (id) => waiting.delete(id);

    // MV keeps its PIXI renderer in Graphics._renderer, MZ in
    // Graphics._app. Neither exists until the game boots.
    const engineDetails = () => {
        if (typeof Utils === "undefined" || typeof Graphics === "undefined") return null;
        const renderer = Graphics._renderer || (Graphics._app && Graphics._app.renderer);
        if (!renderer) return null;
        const gl = renderer.gl;
        const mode = !gl ? "Canvas" : gl instanceof WebGL2RenderingContext ? "WebGL 2" : "WebGL 1";
        return [`RPG Maker ${Utils.RPGMAKER_NAME} ${Utils.RPGMAKER_VERSION}`, `PixiJS ${PIXI.VERSION} (${mode})`];
    };

    let detailsSent = false;
    let frameMark = performance.now();
    setInterval(() => {
        const now = performance.now();
        if (!detailsSent) {
            const lines = engineDetails();
            if (lines) {
                post({ type: "details", lines });
                detailsSent = true;
            }
        }
        post({ type: "fps", fps: (frames * 1000) / (now - frameMark) });
        frameMark = now;
        frames = 0;
    }, 1000);

    // MARK: resume point

    // The game saves only on the map or in a menu over it, with no event
    // running. Elsewhere, state that a save file does not hold, such as a
    // battle that loads or a common event that waits, would get lost.
    let resumePoint = settings.resumePoint;
    const makeResumePoint = () => {
        if (typeof Scene_Map === "undefined" || !SceneManager._scene) return null;
        const scene = SceneManager._scene;
        const onMap =
            scene instanceof Scene_Map || (scene instanceof Scene_MenuBase && SceneManager._stack.includes(Scene_Map));
        if (!onMap || SceneManager.isSceneChanging() || $gameParty.inBattle() || $gameMessage.isBusy() ||
            $gameMap.isEventRunning() || $gameTemp.isCommonEventReserved()) return null;
        const system = $gameSystem;
        const kept = [system._framesOnSave, system._bgmOnSave, system._bgsOnSave];
        try {
            // onAfterLoad reads these. A save sets them in onBeforeSave, which
            // also counts the save, so the resume point sets them itself.
            system._framesOnSave = Graphics.frameCount;
            system._bgmOnSave = AudioManager.saveBgm();
            system._bgsOnSave = AudioManager.saveBgs();
            // MV keeps the slot that the save screen selects outside the
            // save contents. MZ keeps it in $gameSystem.
            return JsonEx.stringify({ ...DataManager.makeSaveContents(), savefileId: DataManager._lastAccessedId });
        } finally {
            [system._framesOnSave, system._bgmOnSave, system._bgsOnSave] = kept;
        }
    };

    // When the web content process stops during play, the core loads the
    // page again from the newest of these points. Each point is a save in
    // memory, so the game makes one at most every 30 seconds, and at the
    // start of each map scene: after a transfer, a battle, a menu, or a load.
    const resumePointInterval = 30000;
    let resumePointTime = -Infinity;
    let resumePointScene = null;
    // The first map after a reload is at the point that the page loaded.
    // The core counts only a newer point as progress after a stop.
    let atLoadedPoint = false;
    const keepResumePoint = (time) => {
        if (typeof Scene_Map === "undefined") return;
        const scene = SceneManager._scene;
        if (scene instanceof Scene_Title || scene instanceof Scene_Gameover) {
            if (scene !== resumePointScene) {
                resumePointScene = scene;
                post({ type: "resumePoint", point: null });
            }
            return;
        }
        const newMap = scene instanceof Scene_Map && scene !== resumePointScene;
        if (newMap && atLoadedPoint) {
            atLoadedPoint = false;
            resumePointTime = time;
            resumePointScene = scene;
            return;
        }
        if (!newMap && time - resumePointTime < resumePointInterval) return;
        let point;
        try {
            point = makeResumePoint();
        } catch (error) {
            post({ type: "log", text: `no resume point: ${error}`.toWellFormed() });
            resumePointTime = time;
            resumePointScene = scene;
            return;
        }
        if (!point) return;
        resumePointTime = time;
        resumePointScene = scene;
        post({ type: "resumePoint", point });
    };

    // A save in an event, such as an MZ autosave after a transfer, makes no
    // resume point. A stop then goes to the title screen, because the last
    // point is older than the save, and a later save from it would replace
    // the newer save.
    window.addEventListener("load", () => {
        if (typeof DataManager === "undefined" || !DataManager.saveGame) return;
        const saveGame = DataManager.saveGame;
        DataManager.saveGame = function (...args) {
            const result = saveGame.apply(this, args);
            let point = null;
            try {
                point = makeResumePoint();
            } catch (error) {
                post({ type: "log", text: `no resume point: ${error}`.toWellFormed() });
            }
            if (!point) resumePointTime = -Infinity;
            post({ type: "resumePoint", point });
            return result;
        };
    });

    // The boot scene, and the plugins that change it, choose the next
    // scene in start(), so the map must replace that choice after it. The
    // plugins are in the page when the load event comes.
    if (resumePoint) {
        window.addEventListener("load", () => {
            if (typeof Scene_Boot === "undefined") {
                resumePoint = null;
                return;
            }
            const start = Scene_Boot.prototype.start;
            Scene_Boot.prototype.start = function () {
                Scene_Boot.prototype.start = start;
                start.call(this);
                try {
                    DataManager.createGameObjects();
                    const contents = JsonEx.parse(resumePoint);
                    DataManager.extractSaveContents(contents);
                    if (contents.savefileId) DataManager._lastAccessedId = contents.savefileId;
                    DataManager.correctDataErrors?.();
                    // A balloon or an animation that a parallel event waits
                    // for had a sprite on the old page. MZ ends the wait only
                    // when that sprite goes away.
                    const characters = [$gamePlayer, ...$gamePlayer.followers()._data, ...$gameMap.vehicles(),
                        ...$gameMap.events()];
                    for (const character of characters) {
                        character.endBalloon();
                        character.endAnimation();
                    }
                    $gameSystem.onAfterLoad();
                    SceneManager.goto(Scene_Map);
                    atLoadedPoint = true;
                    post({ type: "log", text: "the game is back at its resume point" });
                    post({ type: "restarted", atResumePoint: true });
                } catch (error) {
                    post({ type: "log", text: `the resume point did not load: ${error}`.toWellFormed() });
                    DataManager.setupNewGame();
                    post({ type: "restarted", atResumePoint: false });
                }
            };
        });
    }

    let playingMedia = [];
    const audioContext = () => (typeof WebAudio !== "undefined" ? WebAudio._context : null);

    const keyNames = {
        13: "Enter", 27: "Escape", 8: "Backspace", 9: "Tab", 32: " ", 16: "Shift", 17: "Control", 18: "Alt",
        33: "PageUp", 34: "PageDown", 35: "End", 36: "Home", 37: "ArrowLeft", 38: "ArrowUp", 39: "ArrowRight",
        40: "ArrowDown", 45: "Insert", 46: "Delete",
    };
    // SDL scancode to the DOM keyCode that Input.keyMapper reads.
    const keyCodes = { 40: 13, 41: 27, 42: 8, 43: 9, 44: 32, 73: 45, 74: 36, 75: 33, 76: 46, 77: 35, 78: 34,
        79: 39, 80: 37, 81: 40, 82: 38, 98: 96, 224: 17, 225: 16, 226: 18, 228: 17, 229: 16, 230: 18 };
    for (let i = 0; i < 26; i++) keyCodes[4 + i] = 65 + i;
    for (let i = 0; i < 9; i++) keyCodes[30 + i] = 49 + i;
    keyCodes[39] = 48;
    for (let i = 0; i < 12; i++) keyCodes[58 + i] = 112 + i;
    for (let i = 0; i < 9; i++) keyCodes[89 + i] = 97 + i;

    window.__mvmz = {
        key(scancode, pressed) {
            const keyCode = keyCodes[scancode];
            if (!keyCode) return;
            const key = keyNames[keyCode] || String.fromCharCode(keyCode).toLowerCase();
            const event = new KeyboardEvent(pressed ? "keydown" : "keyup", { key, bubbles: true, cancelable: true });
            Object.defineProperty(event, "keyCode", { get: () => keyCode });
            Object.defineProperty(event, "which", { get: () => keyCode });
            (document.activeElement || document).dispatchEvent(event);
        },
        pause() {
            // A second pause finds the media that the first one paused, and
            // the resume would then play none of it.
            if (!paused) {
                paused = true;
                const context = audioContext();
                // RPG Maker MZ stops the game on any unhandled rejection. WebKit
                // rejects a pending suspend() or play() with AbortError when a
                // resume() or pause() comes before it ends.
                if (context && context.state === "running") context.suspend().catch(() => {});
                const media = [...document.querySelectorAll("video, audio")].filter((m) => !m.paused);
                media.forEach((m) => m.pause());
                // A video that plays only to load stays paused on resume.
                playingMedia = media.filter((m) => !priming.has(m) || gamePlayed.has(m));
            }
            try {
                // Until the boot scene ends, the resume point that the page
                // loads is still the newest game state.
                const scene = typeof SceneManager !== "undefined" && SceneManager._scene;
                if (scene && !(scene instanceof Scene_Boot)) resumePoint = null;
                return resumePoint || makeResumePoint();
            } catch (error) {
                post({ type: "log", text: `no resume point: ${error}`.toWellFormed() });
                return null;
            }
        },
        resume() {
            paused = false;
            const context = audioContext();
            if (context && context.state === "suspended") context.resume().catch(() => {});
            playingMedia.forEach((m) => m.play().catch(() => {}));
            playingMedia = [];
            // MV counts the time since its last update, and would run
            // up to 15 updates at once to catch up with the pause.
            if (typeof SceneManager !== "undefined" && "_currentTime" in SceneManager) {
                SceneManager._currentTime = performance.now();
            }
            reportFrame = true;
            schedule();
        },
        setSpeed(multiplier) {
            speed = multiplier;
            applySpeed();
        },
    };

    // MARK: log

    for (const level of ["log", "info", "warn", "error"]) {
        const original = console[level].bind(console);
        console[level] = (...args) => {
            original(...args);
            post({ type: "log", text: `console.${level}: ${args.map(String).join(" ")}`.toWellFormed() });
        };
    }
    // An error in the top level of main.js stops the start of the game when
    // it comes before main.js sets window.onload, as MV does at its end. A
    // plugin can then set window.onload that calls the missing onload of
    // main.js and throws, and another plugin can start the game itself, also
    // after a wait. So a window.onload that a plugin set stops the start
    // only when it throws or its promise rejects. MZ asks for its first
    // frame after the load event, and its own error listener stops the start
    // before that. The filename of the error is the script that threw, which
    // can be a script that main.js called.
    let mainError = null;
    window.addEventListener("error", (e) => {
        const script = document.currentScript?.src;
        if (script && new URL(script).pathname.endsWith("/js/main.js") && window.onload === null) {
            mainError = e.message;
        }
        post({ type: "log", text: `error: ${e.message} at ${e.filename}:${e.lineno}`.toWellFormed() });
    });
    // MV and MZ print their other boot errors into an error printer.
    let bootReported = false;
    const reportBootError = (message) => {
        if (bootReported || frameShown || !message) return;
        bootReported = true;
        post({ type: "bootError", message: message.replace(/\s*\n\s*/g, ": ").toWellFormed() });
    };
    new MutationObserver((records, observer) => {
        if (frameShown) return observer.disconnect();
        reportBootError(document.querySelector("#errorPrinter, #ErrorPrinter")?.innerText.trim());
    }).observe(document, { childList: true, subtree: true, characterData: true });
    // The load listener of this script runs before the ones of the game.
    // WebKit fires pageshow after the last load listener and its promise
    // callbacks, and before any timer.
    let startPromise = null;
    let onloadThrew = false;
    window.addEventListener("load", () => {
        const onload = window.onload;
        if (!mainError || !onload) return;
        // An async onload, such as one that waits and then calls the
        // missing onload of main.js, fails with a rejection, not an error.
        window.onload = function (event) {
            try {
                startPromise = onload.call(this, event);
            } catch (error) {
                onloadThrew = true;
                throw error;
            }
            return startPromise;
        };
    });
    window.addEventListener("pageshow", (e) => {
        // A script can send its own pageshow event before the load event.
        if (!e.isTrusted) return;
        if (!waiting.size && (window.onload === null || onloadThrew)) reportBootError(mainError);
    });
    window.addEventListener("unhandledrejection", (e) => {
        post({ type: "log", text: `unhandled rejection: ${e.reason}`.toWellFormed() });
        if (e.promise === startPromise && !waiting.size) reportBootError(mainError);
    });

    if (!settings.smooth) {
        document.addEventListener("DOMContentLoaded", () => {
            const style = document.createElement("style");
            style.textContent = "canvas, video { image-rendering: pixelated; }";
            document.head.appendChild(style);
        });
    }
})();
