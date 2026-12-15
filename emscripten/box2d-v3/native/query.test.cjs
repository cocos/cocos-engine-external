// Run with Node.js 18+ using node --test native/query.test.cjs from emscripten/box2d-v3.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');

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

// Cocos ERaycast2DType values are part of the bridge ABI.
const CLOSEST = 0, ANY = 1, ALL_CLOSEST = 2, ALL = 3;
const HIGH_BIT = 0x80000000;
const DISTANCE = 258;

function scene(t, radius) {
    const world = api.b2v3_worldCreate(0, 0, 1);
    assert.ok(world);
    const scratch = api.b2v3_alloc(6 * 4);
    t.after(() => {
        api.b2v3_free(scratch);
        api.b2v3_worldDestroy(world);
    });

    // The nearest body is dynamic. The static and kinematic trees are visited first.
    // A zero simulation mask must still allow explicit queries against either group.
    const boxes = Array.from({ length: 128 }, (_, i) => {
        const body = api.b2v3_bodyCreate(world, 2 - i % 3, 2 * (i + 1), 0, 0);
        const shape = api.b2v3_shapeBox(body, 0, 0, 0.5, 0.5, 0, 1, 0, 0, 0, i % 2 ? 1 : HIGH_BIT, 0);
        assert.ok(shape);
        return shape;
    });

    function cast(mode, mask = 0xffffffff, x = 0, dx = DISTANCE) {
        const path = [x, 0, dx, 0, mask];
        if (radius) {
            // A single vertex with a radius sweeps a circle.
            new Float32Array(api.memory.buffer, scratch, 2).fill(0);
            if (mode === undefined) api.b2v3_worldShapeCast(world, scratch, 1, radius, ...path);
            else api.b2v3_worldShapeCastWithMode(world, scratch, 1, radius, ...path, mode);
        } else if (mode === undefined) {
            api.b2v3_worldRay(world, ...path);
        } else {
            api.b2v3_worldRayWithMode(world, ...path, mode);
        }
        // Read the native hit buffer directly, without engine-side sorting or truncation.
        const count = api.b2v3_worldHitCount(world);
        const shape = new Uint32Array(api.memory.buffer, scratch, 1);
        const fields = new Float32Array(api.memory.buffer, scratch + 4, 5);
        return Array.from({ length: count }, (_, i) => {
            api.b2v3_worldHit(world, i, scratch);
            const [px, py, nx, ny, fraction] = fields;
            return { shape: shape[0], px, py, nx, ny, fraction };
        }).sort((a, b) => a.fraction - b.fraction);
    }
    return { boxes, cast };
}

for (const [kind, radius] of [['ray', 0], ['circle sweep', 0.25]]) {
    test(`${kind} retains 128 fixture hits for the legacy export and both all-hit modes`, (t) => {
        const { boxes, cast } = scene(t, radius);
        const all = cast(ALL);
        assert.deepEqual(all.map((hit) => hit.shape), boxes);
        assert.deepEqual(cast(), all);
        // Only Cocos knows which fixture handles belong to the same collider.
        assert.deepEqual(cast(ALL_CLOSEST), all);
    });

    test(`${kind} stores one hit for Any and the nearest hit across trees for Closest`, (t) => {
        const { boxes, cast } = scene(t, radius);
        const any = cast(ANY);
        assert.equal(any.length, 1);
        assert.ok(boxes.includes(any[0].shape));
        const hits = cast(CLOSEST);
        assert.equal(hits.length, 1);
        const hit = hits[0];
        assert.equal(hit.shape, boxes[0]);
        assert.deepEqual([hit.px, hit.py, hit.nx, hit.ny], [1.5, 0, -1, 0]);
        // Allow Box2D's linear slop when checking the displacement of the circle center.
        assert.ok(Math.abs(hit.fraction * DISTANCE - (1.5 - radius)) < 0.006);
        assert.deepEqual(cast(CLOSEST, 0xffffffff, DISTANCE, -DISTANCE).map((h) => h.shape), [boxes.at(-1)]);
    });

    test(`${kind} honors 32-bit masks and clears previous results on a miss`, (t) => {
        const { boxes, cast } = scene(t, radius);
        const odd = boxes.filter((_, i) => i % 2 === 0);
        assert.deepEqual(cast(ALL, HIGH_BIT).map((h) => h.shape), odd);
        assert.deepEqual(cast(CLOSEST, 1).map((h) => h.shape), [boxes[1]]);
        const any = cast(ANY, HIGH_BIT);
        assert.equal(any.length, 1);
        assert.ok(odd.includes(any[0].shape));
        assert.deepEqual(cast(ANY, 0), []);
        assert.deepEqual(cast(CLOSEST, 2), []);
    });

    test(`${kind} skips the initially overlapping box and continues the cast`, (t) => {
        const { boxes, cast } = scene(t, radius);
        for (const mode of [undefined, ANY, CLOSEST, ALL, ALL_CLOSEST]) {
            // Start inside a static box, visited before the dynamic box at x = 8.
            assert.deepEqual(cast(mode, 0xffffffff, 6, 0.25), []);
            assert.deepEqual(cast(mode, 0xffffffff, 6, 2).map((h) => h.shape), [boxes[3]]);
        }
    });
}
