const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const wasm = new WebAssembly.Module(readFileSync(join(__dirname, '..', 'box2d-v3.wasm')));
const api = new WebAssembly.Instance(wasm, {
    env: { emscripten_notify_memory_growth() {} },
    wasi_snapshot_preview1: {
        clock_time_get(_clock, _precision, out) {
            new DataView(api.memory.buffer).setBigUint64(out, process.hrtime.bigint(), true);
            return 0;
        },
        proc_exit(status) { assert.fail(`WASM exited with status ${status}`); },
        fd_write() { assert.fail('Unexpected diagnostic from Box2D'); },
    },
}).exports;
api._initialize();
module.exports = api;
