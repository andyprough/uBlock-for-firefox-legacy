'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const root = path.resolve(__dirname, '../..');

const background = fs.readFileSync(
    path.join(root, 'src/js/background.js'),
    'utf8'
);

const startup = fs.readFileSync(
    path.join(root, 'src/js/start.js'),
    'utf8'
);

const compiled = background.match(/compiledMagic:\s*(\d+)/);
const selfie = background.match(/selfieMagic:\s*(\d+)/);

assert(compiled && selfie, 'Cache versions not found');

const settings = {
    compiledMagic: Number(compiled[1]),
    selfieMagic: Number(selfie[1])
};

const functions = startup.match(
    /^const onSystemSettingsReady = fetched => \{[\s\S]*?^\};/gm
);

assert(
    functions && functions.length === 1,
    'Startup cache invalidation function not found uniquely'
);

function test(name, oldCompiled, oldSelfie, purge, destroy) {
    const calls = [];

    const context = vm.createContext({
        µb: {
            systemSettings: settings,
            assets: {
                remove(pattern) {
                    assert(pattern.test('compiled/test-list'));
                    assert(!pattern.test('user-filters'));
                    assert(!pattern.test('assets/test-list'));
                    calls.push('purge');
                }
            },
            selfieManager: {
                destroy() {
                    calls.push('destroy');
                }
            }
        },
        vAPI: {
            storage: {
                set(value) {
                    assert.strictEqual(
                        value.compiledMagic,
                        settings.compiledMagic
                    );
                    assert.strictEqual(
                        value.selfieMagic,
                        settings.selfieMagic
                    );
                    calls.push('save');
                }
            }
        }
    });

    vm.runInContext(functions[0], context);

    const handler = vm.runInContext(
        'onSystemSettingsReady',
        context
    );

    const originalSelfie = { cached: true };

    const fetched = {
        compiledMagic: oldCompiled,
        selfieMagic: oldSelfie,
        selfie: originalSelfie,
        userSettings: 'preserve'
    };

    handler(fetched);

    const expected = [];

    if (purge) {
        expected.push('purge');
    }

    if (destroy) {
        expected.push('destroy', 'save');
    }

    assert.deepStrictEqual(calls, expected);

    assert.strictEqual(
        fetched.selfie,
        destroy ? null : originalSelfie
    );

    assert.strictEqual(
        fetched.userSettings,
        'preserve'
    );

    console.log('PASS:', name);
}

console.log('Current cache versions:', settings);

test(
    'Unchanged versions preserve existing caches',
    settings.compiledMagic,
    settings.selfieMagic,
    false, false
);

test(
    'Compiled version change purges compiled data and selfie',
    settings.compiledMagic - 1,
    settings.selfieMagic,
    true, true
);

test(
    'Selfie version change invalidates selfie only',
    settings.compiledMagic,
    settings.selfieMagic - 1,
    false, true
);

test(
    'Both version changes invalidate both caches',
    settings.compiledMagic - 1,
    settings.selfieMagic - 1,
    true, true
);

test(
    'Missing cache versions trigger invalidation',
    undefined,
    undefined,
    true, true
);

console.log('\nTOTAL: 5 cache invalidation tests passed.');
