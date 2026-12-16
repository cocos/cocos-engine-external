// Run with Node.js 18+ using node --test native/joint.test.cjs from emscripten/box2d-v3.
const assert = require('node:assert/strict');
const test = require('node:test');
const api = require('./wasm-fixture.cjs');

const ROPE = 0, WELD = 2;

function suspension(t, ropes, weldFirst) {
    const world = api.b2v3_worldCreate(0, -10, 1);
    assert.ok(world);
    const params = api.b2v3_alloc(2 * 4);
    t.after(() => {
        api.b2v3_free(params);
        api.b2v3_worldDestroy(world);
    });
    const body = api.b2v3_bodyCreate(world, 2, 0, -2, 0);
    const ground = api.b2v3_bodyCreate(world, 0, 0, 0, 0);
    assert.ok(api.b2v3_shapeBox(body, 0, 0, 0.5, 0.5, 0, 1, 0, 0, 0, 1, 1));

    function connect(kind) {
        // The ropes span 2 m but allow 20 m. Only the weld supports the 1 kg box.
        new Float32Array(api.memory.buffer, params, 2).set([kind === ROPE ? 20 : 0, 0]);
        const id = api.b2v3_jointCreate(kind, body, ground, 0, 0, 0, kind === WELD ? -2 : 0, 0, 0, 0, params);
        assert.ok(id);
        return id;
    }

    let weld;
    if (weldFirst) weld = connect(WELD);
    for (let i = 0; i < ropes; ++i) connect(ROPE);
    if (!weldFirst) weld = connect(WELD);

    function step() {
        api.b2v3_worldStep(world, 1 / 60, 4);
        const count = api.b2v3_worldJointEventCount(world);
        return Array.from({ length: count }, (_, i) => api.b2v3_worldJointEvent(world, i));
    }
    return { body, weld, step };
}

// With 24 graph colors a dynamic-static pair can use slots 22 down to 1.
// Adding the weld last forces it into overflow once 22 slack ropes occupy those slots.
for (const [ropes, weldFirst] of [[21, false], [22, false], [22, true], [30, false]]) {
    test(`one force event per step with ${ropes} ropes and the weld created ${weldFirst ? 'first' : 'last'}`, (t) => {
        const { weld, step } = suspension(t, ropes, weldFirst);
        api.b2v3_jointSetBreakThresholds(weld, 1, 0);
        assert.deepEqual(step(), [weld]);
        assert.deepEqual(step(), [weld]);
        api.b2v3_jointSetBreakThresholds(weld, 100, 0);
        assert.deepEqual(step(), []);
        api.b2v3_jointSetBreakThresholds(weld, 0, 0);
        assert.deepEqual(step(), []);
    });
}

test('overflow also reports torque with force events disabled', (t) => {
    const { body, weld, step } = suspension(t, 22, false);
    api.b2v3_jointSetBreakThresholds(weld, 0, 1);
    assert.deepEqual(step(), []);
    api.b2v3_bodyTorque(body, 0, 10, 1);
    assert.deepEqual(step(), [weld]);
});
