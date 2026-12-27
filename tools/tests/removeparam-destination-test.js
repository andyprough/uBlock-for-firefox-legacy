'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const testFile = path.join(
    __dirname, 'entity-origin-test.js'
);

const context = vm.createContext({
    require,
    process,
    __dirname,
    console: {
        log() {},
        error() {}
    }
});

vm.runInContext(
    fs.readFileSync(testFile, 'utf8'),
    context,
    { filename: testFile }
);

const baseline = vm.runInContext(
    'passed + multiPassed',
    context
);

if (baseline !== 69) {
    throw new Error('Entity-origin baseline failed');
}

vm.runInContext(`
    sandbox.µBlock.logger = {
        writeOne: function() {}
    };
    sandbox.µBlock.orphanizeString = function(s) {
        return String(s);
    };

    sandbox.µBlock.arrayFrom =
        sandbox.µBlock.arrayFrom || Array.from;
`, context);

const engine = vm.runInContext(
    'sandbox.µBlock.staticNetFilteringEngine',
    context
);

let passed = 0;
let failed = 0;

function check(name, condition) {
    if (condition) {
        console.log('PASS:', name);
        passed++;
    } else {
        console.log('FAIL:', name);
        failed++;
    }
}

function compile(rule) {
    const writer = {
        properties: new Map([
            ['assetKey', 'removeparam-destination-test']
        ]),
        section: 0,
        rows: [],
        select(section) {
            this.section = section;
        },
        push(data) {
            this.rows.push({
                section: this.section,
                data
            });
        }
    };

    return {
        accepted: engine.compile(rule, writer) === true,
        rows: writer.rows
    };
}

const globalRule = '*$removeparam=probe';

const positive = globalRule + ',to=alpha.test';
const negative = globalRule + ',to=~alpha.test';

const multiple =
    globalRule + ',to=alpha.test|beta.test';

const mixed =
    globalRule + ',to=alpha.test|~safe.alpha.test';

const namedException =
    '@@*$removeparam=probe,to=alpha.test';

const blanketException =
    '@@*$removeparam,to=alpha.test';

const originScoped =
    positive + ',domain=sitealpha.*';

const scriptScoped = positive + ',script';

console.log('Existing entity-origin tests: 69 passed');

console.log('\n=== DESTINATION RUNTIME TESTS ===');

const cases = [
    [
        'Positive exact hostname',
        [positive], 'alpha.test', true
    ],
    [
        'Positive subdomain',
        [positive], 'cdn.alpha.test', true
    ],
    [
        'Positive excludes unrelated hostname',
        [positive], 'beta.test', false
    ],
    [
        'Positive respects hostname label boundary',
        [positive], 'notalpha.test', false
    ],
    [
        'Positive excludes suffix lookalike',
        [positive], 'alpha.test.example', false
    ],
    [
        'Negative excludes exact hostname',
        [negative], 'alpha.test', false
    ],
    [
        'Negative excludes subdomain',
        [negative], 'cdn.alpha.test', false
    ],
    [
        'Negative allows unrelated hostname',
        [negative], 'beta.test', true
    ],
    [
        'Negative respects hostname label boundary',
        [negative], 'notalpha.test', true
    ],
    [
        'Multiple positive destinations',
        [multiple], 'cdn.beta.test', true
    ],
    [
        'Mixed restriction includes permitted hostname',
        [mixed], 'alpha.test', true
    ],
    [
        'Mixed restriction excludes protected hostname',
        [mixed], 'safe.alpha.test', false
    ],
    [
        'Mixed restriction excludes protected subdomain',
        [mixed], 'cdn.safe.alpha.test', false
    ],
    [
        'Mixed restriction excludes unrelated hostname',
        [mixed], 'beta.test', false
    ],
    [
        'Uppercase destination option',
        [globalRule + ',to=ALPHA.TEST'],
        'alpha.test', true
    ],
    [
        'Single-label destination suffix',
        [globalRule + ',to=test'],
        'alpha.test', true
    ],
    [
        'Duplicate destination hostnames',
        [globalRule + ',to=alpha.test|alpha.test'],
        'alpha.test', true
    ],
    [
        'Named exception protects matching destination',
        [globalRule, namedException],
        'alpha.test', false
    ],
    [
        'Named exception excludes other destinations',
        [globalRule, namedException],
        'beta.test', true
    ],
    [
        'Blanket exception protects matching destination',
        [globalRule, blanketException],
        'alpha.test', false
    ],
    [
        'Blanket exception excludes other destinations',
        [globalRule, blanketException],
        'beta.test', true
    ],
    [
        'Origin and destination restrictions both match',
        [originScoped],
        'alpha.test', true, 'sitealpha.test', 'script'
    ],
    [
        'Origin restriction excludes other origin',
        [originScoped],
        'alpha.test', false, 'sitebeta.test', 'script'
    ],
    [
        'Destination restriction excludes other destination',
        [originScoped],
        'beta.test', false, 'sitealpha.test', 'script'
    ],
    [
        'Destination with script restriction matches',
        [scriptScoped],
        'alpha.test', true, 'sitealpha.test', 'script'
    ],
    [
        'Destination with script restriction excludes image',
        [scriptScoped],
        'alpha.test', false, 'sitealpha.test', 'image'
    ],
    [
        'Badfilter disables destination-scoped removal',
        [positive, positive + ',badfilter'],
        'alpha.test', false
    ]
];

for (const test of cases) {
    const [
        name,
        rules,
        hostname,
        changed,
        page = 'sitealpha.test',
        type = 'main_frame'
    ] = test;

    try {
        for (const rule of rules) {
            if (!compile(rule).accepted) {
                throw new Error(
                    'Rule failed to compile: ' + rule
                );
            }
        }

        vm.runInContext(
            'loadRules(' + JSON.stringify(rules) + ')',
            context
        );

        const base = 'https://' + hostname + '/';

        const requestContext = {
            requestURL: base + '?probe=123&keep=456',
            requestHostname: hostname,
            requestType: type,
            pageHostname: page,
            pageDomain: page,
            rootHostname: page,
            rootDomain: page
        };

        const expected = changed
            ? base + '?keep=456'
            : undefined;

        const actual =
            engine.removeParameters(requestContext);

        check(name, actual === expected);

        if (actual !== expected) {
            console.log('  Expected:', expected);
            console.log('  Actual:  ', actual);
        }

    } catch (error) {
        check(name, false);
        console.log('  Reason:', error.message);
    }
}

console.log('\n=== UNSUPPORTED SYNTAX SAFETY TESTS ===');

const rejected = [
    '*$script,to=alpha.test',
    '@@*$script,to=alpha.test',
    '||alpha.test^$to=beta.test',
    '*$removeparam=probe,to=',
    '*$removeparam=probe,to=alpha.test|',
    '*$removeparam=probe,to=|alpha.test',
    '*$removeparam=probe,to=~',
    '*$removeparam=probe,~to=alpha.test',
    '*$removeparam=probe,to=alpha.test,to=beta.test',
    '*$removeparam=probe,to=alpha..test',
    '*$removeparam=probe,to=-alpha.test',
    '*$removeparam=probe,to=alpha.test:443',
    '*$removeparam=probe,to=alpha.*.test',
    '*$removeparam=probe,to=/alpha/',
    '*$removeparam=probe,to=alpha.test,match-case',
    '*$removeparam=probe,to=alpha.test,redirect=noopjs'
];

for (const rule of rejected) {
    try {
        const result = compile(rule);

        check(
            'Rejected ' + rule,
            result.accepted === false &&
            result.rows.length === 0
        );
    } catch (error) {
        check('Rejected ' + rule, false);
        console.log('  Unexpected error:', error.message);
    }
}


console.log('\n=== DESTINATION PERSISTENCE AND SAFETY TESTS ===');

const blockingRule = '||alpha.test^$script';

const pathScoped =
    '||alpha.test/safe/$removeparam=probe,to=alpha.test';

const largeNegativeList = globalRule + ',to=' +
    Array.from(
        { length: 250 },
        (_, i) => '~excluded' + i + '.test'
    ).join('|');

const additionalCases = [
    {
        name: 'Destination option before removeparam',
        rules: ['*$to=alpha.test,removeparam=probe'],
        changed: true
    },
    {
        name: 'Negative parent overrides positive subdomain',
        rules: [globalRule + ',to=cdn.alpha.test|~alpha.test'],
        host: 'cdn.alpha.test',
        changed: false
    },
    {
        name: 'Positive restriction matches absolute DNS hostname',
        rules: [positive],
        host: 'alpha.test.',
        changed: true
    },
    {
        name: 'Negative restriction protects absolute DNS hostname',
        rules: [negative],
        host: 'alpha.test.',
        changed: false
    },
    {
        name: 'Destination hostname comparison is case-insensitive',
        rules: [positive],
        host: 'ALPHA.TEST',
        changed: true
    },
    {
        name: 'Important removal overrides destination blanket exception',
        rules: [globalRule + ',important', blanketException],
        changed: true
    },
    {
        name: 'Important removal overrides destination named exception',
        rules: [globalRule + ',important', namedException],
        changed: true
    },
    {
        name: 'URL path and destination restrictions match together',
        rules: [pathScoped],
        requestPath: '/safe/article',
        changed: true
    },
    {
        name: 'Destination restriction preserves URL path boundary',
        rules: [pathScoped],
        requestPath: '/other/article',
        changed: false
    },
    {
        name: 'Large negative destination list protects subdomain',
        rules: [largeNegativeList],
        host: 'cdn.excluded249.test',
        changed: false
    },
    {
        name: 'Large negative destination list permits unrelated host',
        rules: [largeNegativeList],
        changed: true
    },
    {
        name: 'Destination removal rule does not block script',
        rules: [positive],
        type: 'script',
        changed: true,
        networkResult: 0
    },
    {
        name: 'Independent script blocking remains effective',
        rules: [positive, blockingRule],
        type: 'script',
        changed: true,
        networkResult: 1
    },
    {
        name: 'Destination blanket exception does not allow blocked script',
        rules: [globalRule, blanketException, blockingRule],
        type: 'script',
        changed: false,
        networkResult: 1
    },
    {
        name: 'Restored positive destination matches',
        rules: [positive],
        restore: true,
        changed: true
    },
    {
        name: 'Restored positive destination remains restricted',
        rules: [positive],
        host: 'beta.test',
        restore: true,
        changed: false
    },
    {
        name: 'Restored negative destination remains protected',
        rules: [negative],
        host: 'cdn.alpha.test',
        restore: true,
        changed: false
    },
    {
        name: 'Restored negative restriction permits other hosts',
        rules: [negative],
        host: 'beta.test',
        restore: true,
        changed: true
    },
    {
        name: 'Restored mixed destination preserves exclusion',
        rules: [mixed],
        host: 'cdn.safe.alpha.test',
        restore: true,
        changed: false
    },
    {
        name: 'Restored origin and destination combination matches',
        rules: [originScoped],
        type: 'script',
        restore: true,
        changed: true
    },
    {
        name: 'Restored destination named exception protects parameter',
        rules: [globalRule, namedException],
        restore: true,
        changed: false
    },
    {
        name: 'Restored destination blanket exception protects parameters',
        rules: [globalRule, blanketException],
        restore: true,
        changed: false
    },
    {
        name: 'Restored badfilter remains effective',
        rules: [positive, positive + ',badfilter'],
        restore: true,
        changed: false
    },
    {
        name: 'Restored rules preserve independent script blocking',
        rules: [globalRule, blanketException, blockingRule],
        type: 'script',
        restore: true,
        changed: false,
        networkResult: 1
    }
];

for (const test of additionalCases) {
    try {
        for (const rule of test.rules) {
            if (!compile(rule).accepted) {
                throw new Error(
                    'Rule failed to compile: ' + rule
                );
            }
        }

        vm.runInContext(
            'loadRules(' + JSON.stringify(test.rules) + ')',
            context
        );

        if (test.restore) {
            const selfie = JSON.parse(
                JSON.stringify(engine.toSelfie())
            );

            engine.reset();
            engine.fromSelfie(selfie);
        }

        const host = test.host || 'alpha.test';
        const requestPath = test.requestPath || '/';
        const page = test.page || 'sitealpha.test';

        const base = 'https://' + host + requestPath;

        const requestContext = {
            requestURL: base + '?probe=123&keep=456',
            requestHostname: host,
            requestType: test.type || 'main_frame',
            pageHostname: page,
            pageDomain: page,
            rootHostname: page,
            rootDomain: page
        };

        const expected = test.changed
            ? base + '?keep=456'
            : undefined;

        const actual =
            engine.removeParameters(requestContext);

        if (actual !== expected) {
            throw new Error(
                'Expected ' + String(expected) +
                ', got ' + String(actual)
            );
        }

        if (test.networkResult !== undefined) {
            const result = engine.matchString(requestContext);

            if (result !== test.networkResult) {
                throw new Error(
                    'Expected network result ' +
                    test.networkResult + ', got ' + result
                );
            }
        }

        check(test.name, true);

    } catch (error) {
        check(test.name, false);
        console.log('  Reason:', error.message);
    }
}

console.log('\n=== ADDITIONAL MALFORMED SYNTAX TESTS ===');

const additionalRejected = [
    globalRule + ',to=alpha.test|beta.*.test',
    globalRule + ',to=alpha.test|~beta.*.test',
    globalRule + ',to=~alpha.test|',
    globalRule + ',to=alpha.test.',
    globalRule + ',to=alpha.test|beta-.test',
    globalRule + ',to=' + 'a'.repeat(64) + '.test',
    globalRule + ',to=' +
        Array(4).fill('a'.repeat(63)).join('.'),
    positive + ',domain=sitealpha.test,denyallow=beta.test',
    positive + ",csp=script-src 'none'"
];

for (const rule of additionalRejected) {
    try {
        const result = compile(rule);

        check(
            'Rejected ' + rule,
            result.accepted === false &&
            result.rows.length === 0
        );
    } catch (error) {
        check('Rejected ' + rule, false);
        console.log('  Unexpected error:', error.message);
    }
}

console.log('\n=== RESULTS ===');
console.log('Passed:', passed);
console.log('Failed:', failed);

if (failed !== 0) {
    process.exitCode = 1;
}
