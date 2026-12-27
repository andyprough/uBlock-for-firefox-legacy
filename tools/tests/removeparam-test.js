'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const testFile = path.join(__dirname, 'entity-origin-test.js');

const context = vm.createContext({
    require,
    process,
    __dirname,
    console: {
        log() {},
        error: console.error
    }
});

// Reuse the existing production-engine test harness.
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
    throw new Error(
        'Existing entity-origin regression baseline failed'
    );
}

console.log('Existing entity-origin tests: 69 passed');
console.log();
console.log('=== REMOVE PARAMETER PARSER TESTS ===');

const cases = [
    [
        'Global literal parameter',
        '*$removeparam=utm_source'
    ],
    [
        'Hostname-scoped literal parameter',
        '||example.com^$removeparam=utm_source'
    ],
    [
        'Origin-scoped literal parameter',
        '||example.com^$removeparam=utm_source,domain=sitealpha.*'
    ],
    [
        'Literal parameter exception',
        '@@||example.com^$removeparam=utm_source'
    ]
];


cases.push(
    ['Global blanket exception', '@@*$removeparam'],
    ['Hostname-scoped blanket exception',
     '@@||example.com^$removeparam']
);

let passed = 0;
let failed = 0;

for (const [name, rule] of cases) {
    const unsupported = vm.runInContext(
        'parser.parse(' + JSON.stringify(rule) +
        '); parser.unsupported',
        context
    );

    if (unsupported) {
        console.log('FAIL: ' + name);
        failed++;
    } else {
        console.log('PASS: ' + name);
        passed++;
    }
}

console.log();
console.log('Removeparam parser tests passed:', passed);
console.log('Removeparam parser tests failed:', failed);

if (failed !== 0) {
    process.exitCode = 1;
}

// ------------------------------------------------------------
// Production compiler acceptance tests.
// These should fail until removeparam support is implemented.
// ------------------------------------------------------------

console.log();
console.log('=== REMOVE PARAMETER COMPILER TESTS ===');

// The production compiler logs unsupported filters.
// Supply a logger for this isolated test environment.
vm.runInContext(
    'sandbox.µBlock.logger = sandbox.µBlock.logger || ' +
    '{ writeOne: function() {} };',
    context
);


// Supply string-value semantics for the production utility
// used when loading badfilter rules.
vm.runInContext(
    'sandbox.µBlock.orphanizeString = ' +
    'sandbox.µBlock.orphanizeString || ' +
    'function(s) { return String(s); };',
    context
);

const engine = vm.runInContext(
    'sandbox.µBlock.staticNetFilteringEngine',
    context
);

function canCompile(rule) {
    const writer = {
        properties: new Map([
            ['assetKey', 'removeparam-test']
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

    return engine.compile(rule, writer) === true;
}

// First confirm that the compiler itself is functional.
if (!canCompile('||example.com^$script')) {
    throw new Error(
        'Existing ordinary network-filter compilation failed'
    );
}

console.log('PASS: Existing network filter compiles');

let compilerPassed = 0;
let compilerFailed = 0;

for (const [name, rule] of cases) {
    if (canCompile(rule)) {
        console.log('PASS:', name);
        compilerPassed++;
    } else {
        console.log(
            'FAIL:',
            name
        );
        compilerFailed++;
    }
}

console.log();
console.log(
    'Removeparam compiler tests passed:',
    compilerPassed
);
console.log(
    'Removeparam compiler tests failed:',
    compilerFailed
);

if (compilerFailed !== 0) {
    process.exitCode = 1;
}

// ------------------------------------------------------------
// URL transformation contract tests.
// Expected to fail until the implementation exists.
// ------------------------------------------------------------

console.log();

console.log('=== UNSUPPORTED SYNTAX SAFETY TESTS ===');

const rejectedCases = [
    '*$removeparam',
    '@@*$removeparam=',
    '@@*$~removeparam',
    '@@*$removeparam,removeparam=a',
    '@@*$removeparam=a,removeparam',
    '@@*$removeparam,removeparam',
    '*$removeparam=/^a/'
];

let rejectedPassed = 0;

for (const rule of rejectedCases) {
    const parserRejected = vm.runInContext(
        'parser.parse(' + JSON.stringify(rule) +
        '); parser.unsupported',
        context
    );

    const compilerRejected = !canCompile(rule);

    if (parserRejected && compilerRejected) {
        console.log('PASS: Rejected', rule);
        rejectedPassed++;
    } else {
        console.log('FAIL: Incorrectly accepted', rule);
        process.exitCode = 1;
    }
}

console.log('Unsupported syntax safety tests passed:',
            rejectedPassed, '/', rejectedCases.length);
console.log();

console.log('=== REMOVE PARAMETER RUNTIME TESTS ===');

const runtimeCases = [
    {
        name: 'Main document removes tracking parameter',
        rules: ['*$removeparam=utm_source'],
        url: 'https://example.com/article?id=42&utm_source=mail',
        page: 'example.com',
        type: 'main_frame',
        expected: 'https://example.com/article?id=42'
    },
    {
        name: 'Duplicate parameters are all removed',
        rules: ['*$removeparam=utm_source'],
        url: 'https://example.com/?utm_source=a&id=42&utm_source=b',
        page: 'example.com',
        type: 'main_frame',
        expected: 'https://example.com/?id=42'
    },
    {
        name: 'URL fragment is preserved',
        rules: ['*$removeparam=utm_source'],
        url: 'https://example.com/?id=42&utm_source=mail#section',
        page: 'example.com',
        type: 'main_frame',
        expected: 'https://example.com/?id=42#section'
    },
    {
        name: 'Unrelated parameter is untouched',
        rules: ['*$removeparam=utm_source'],
        url: 'https://example.com/?id=42',
        page: 'example.com',
        type: 'main_frame',
        expected: undefined
    },
    {
        name: 'Hostname-scoped rule matches',
        rules: ['||example.com^$removeparam=utm_source'],
        url: 'https://example.com/?utm_source=mail&id=42',
        page: 'example.com',
        type: 'main_frame',
        expected: 'https://example.com/?id=42'
    },
    {
        name: 'Hostname-scoped rule does not match elsewhere',
        rules: ['||example.com^$removeparam=utm_source'],
        url: 'https://another.test/?utm_source=mail',
        page: 'another.test',
        type: 'main_frame',
        expected: undefined
    },
    {
        name: 'Entity origin restriction on subresource',
        rules: [
            '||cdn.example.com^$removeparam=utm_source,' +
            'domain=sitealpha.*'
        ],
        url: 'https://cdn.example.com/script.js?utm_source=mail&id=42',
        page: 'sitealpha.test',
        type: 'script',
        expected: 'https://cdn.example.com/script.js?id=42'
    },
    {
        name: 'Entity origin restriction excludes other pages',
        rules: [
            '||cdn.example.com^$removeparam=utm_source,' +
            'domain=sitealpha.*'
        ],
        url: 'https://cdn.example.com/script.js?utm_source=mail',
        page: 'outsider.test',
        type: 'script',
        expected: undefined
    },
    {
        name: 'Matching exception prevents removal',
        rules: [
            '*$removeparam=utm_source',
            '@@*$removeparam=utm_source,domain=sitealpha.*'
        ],
        url: 'https://sitealpha.test/?utm_source=mail&id=42',
        page: 'sitealpha.test',
        type: 'main_frame',
        expected: undefined
    }
];


// Additional runtime safety tests.
const base = 'https://example.com/';
const removeA = '*$removeparam=a';
const removeB = '*$removeparam=b';
const exceptA = '@@*$removeparam=a';

runtimeCases.push(
    ...[
        [
            'Multiple removal rules',
            [removeA, removeB],
            base + '?a=1&keep=2&b=3',
            base + '?keep=2'
        ],
        [
            'Exact parameter name matching',
            [removeA],
            base + '?ab=1&a=2&keep=a',
            base + '?ab=1&keep=a'
        ],
        [
            'Case-sensitive parameter names',
            [removeA],
            base + '?A=1&a=2',
            base + '?A=1'
        ],
        [
            'Uppercase literal rule',
            ['*$removeparam=A'],
            base + '?A=1&a=2',
            base + '?a=2'
        ],
        [
            'Percent-encoded parameter name',
            [removeA],
            base + '?%61=1&keep=2',
            base + '?keep=2'
        ],
        [
            'Preserve unrelated parameter encoding and order',
            [removeA],
            base + '?x=%20&a=1&x=+&y=%2f&z=%2F',
            base + '?x=%20&x=+&y=%2f&z=%2F'
        ],
        [
            'Remove entire query but keep fragment',
            [removeA],
            base + '?a=1#section',
            base + '#section'
        ],
        [
            'Remove empty and valueless parameters',
            [removeA],
            base + '?a&a=&keep=1',
            base + '?keep=1'
        ],
        [
            'Ignore question mark inside fragment',
            [removeA],
            base + '#section?a=1',
            undefined
        ],
        [
            'Malformed unrelated parameter survives',
            [removeA],
            base + '?%zz=1&a=2',
            base + '?%zz=1'
        ],
        [
            'Third-party restriction matches',
            [removeA + ',third-party'],
            base + '?a=1',
            base,
            'sitealpha.test', 'script'
        ],
        [
            'Third-party restriction excludes first party',
            [removeA + ',third-party'],
            base + '?a=1',
            undefined,
            'example.com', 'script'
        ],
        [
            'First-party restriction matches subdomain',
            [removeA + ',~third-party'],
            'https://cdn.example.com/?a=1',
            'https://cdn.example.com/',
            'example.com', 'script'
        ],
        [
            'First-party restriction excludes third party',
            [removeA + ',~third-party'],
            base + '?a=1',
            undefined,
            'sitealpha.test', 'script'
        ],
        [
            'Script restriction matches script',
            [removeA + ',script'],
            base + '?a=1',
            base,
            'sitealpha.test', 'script'
        ],
        [
            'Script restriction excludes image',
            [removeA + ',script'],
            base + '?a=1',
            undefined,
            'sitealpha.test', 'image'
        ],
        [
            'Document restriction matches navigation',
            [removeA + ',document'],
            base + '?a=1',
            base
        ],
        [
            'Document restriction excludes script',
            [removeA + ',document'],
            base + '?a=1',
            undefined,
            'sitealpha.test', 'script'
        ],
        [
            'Exception protects only its named parameter',
            [removeA, removeB, exceptA],
            base + '?a=1&b=2',
            base + '?a=1'
        ],
        [
            'Important removal overrides exception',
            [removeA + ',important', exceptA],
            base + '?a=1',
            base
        ],
        [
            'Badfilter disables removal rule',
            [removeA, removeA + ',badfilter'],
            base + '?a=1',
            undefined
        ],
        [
            'Cache restoration preserves rules and exceptions',
            [removeA, removeB, exceptA],
            base + '?a=1&b=2',
            base + '?a=1',
            'example.com', 'main_frame', true
        ],
        [
            'Removal rule does not block a script',
            [removeA],
            base + '?a=1',
            base,
            'sitealpha.test', 'script', false, 0
        ],
        [
            'Independent script blocking remains effective',
            [removeA, '||example.com^$script'],
            base + '?a=1',
            base,
            'sitealpha.test', 'script', false, 1
        ],
        [
            'Ignore behavioral popup checks',
            [removeA],
            base + '?a=1',
            undefined,
            'example.com', 'popup'
        ],
        [
            'Ignore non-HTTP URLs',
            [removeA],
            'ftp://example.com/?a=1',
            undefined
        ]
    ].map(
        ([name, rules, url, expected, page, type,
          restored, expectedBlocking]) => ({
            name,
            rules,
            url,
            expected,
            page: page || 'example.com',
            type: type || 'main_frame',
            restored,
            expectedBlocking
        })
    )
);


// Blanket exception regression tests.
const blanketException = '@@*$removeparam';
const hostBlanket = '@@||example.com^$removeparam';

runtimeCases.push(
    ...[
        [
            'Global blanket exception preserves all parameters',
            [removeA, removeB, blanketException],
            base + '?a=1&b=2',
            undefined
        ],
        [
            'Hostname blanket exception matches',
            [removeA, hostBlanket],
            base + '?a=1',
            undefined
        ],
        [
            'Hostname blanket exception excludes unrelated host',
            [removeA, hostBlanket],
            'https://another.test/?a=1',
            'https://another.test/',
            'another.test', 'main_frame'
        ],
        [
            'Path-scoped blanket exception matches',
            [removeA, '@@||example.com/safe/$removeparam'],
            base + 'safe/?a=1',
            undefined
        ],
        [
            'Path-scoped blanket exception excludes other path',
            [removeA, '@@||example.com/safe/$removeparam'],
            base + 'unsafe/?a=1',
            base + 'unsafe/'
        ],
        [
            'Entity-scoped blanket exception matches',
            [removeA, blanketException + ',domain=sitealpha.*'],
            base + '?a=1',
            undefined,
            'sitealpha.test', 'script'
        ],
        [
            'Entity-scoped blanket exception excludes other origin',
            [removeA, blanketException + ',domain=sitealpha.*'],
            base + '?a=1',
            base,
            'outsider.test', 'script'
        ],
        [
            'Blanket exception honors negated origin',
            [removeA, blanketException +
                ',domain=sitealpha.*|~admin.sitealpha.test'],
            base + '?a=1',
            base,
            'admin.sitealpha.test', 'script'
        ],
        [
            'XHR blanket exception matches XHR',
            [removeA, blanketException + ',xhr'],
            base + '?a=1',
            undefined,
            'sitealpha.test', 'xmlhttprequest'
        ],
        [
            'XHR blanket exception excludes scripts',
            [removeA, blanketException + ',xhr'],
            base + '?a=1',
            base,
            'sitealpha.test', 'script'
        ],
        [
            'First-party blanket exception matches',
            [removeA, blanketException + ',~3p'],
            base + '?a=1',
            undefined,
            'example.com', 'script'
        ],
        [
            'First-party blanket exception excludes third party',
            [removeA, blanketException + ',~3p'],
            base + '?a=1',
            base,
            'sitealpha.test', 'script'
        ],
        [
            'Important removal overrides blanket exception',
            [removeA + ',important', removeB, blanketException],
            base + '?a=1&b=2',
            base + '?b=2'
        ],
        [
            'Cache restoration preserves blanket exception',
            [removeA, removeB, blanketException],
            base + '?a=1&b=2',
            undefined,
            'example.com', 'main_frame', true
        ],
        [
            'Badfilter disables blanket exception',
            [removeA, blanketException,
             blanketException + ',badfilter'],
            base + '?a=1',
            base
        ],
        [
            'Blanket exception does not override ordinary blocking',
            [removeA, blanketException, '||example.com^$script'],
            base + '?a=1',
            undefined,
            'sitealpha.test', 'script', false, 1
        ]
    ].map(
        ([name, rules, url, expected, page, type,
          restored, expectedBlocking]) => ({
            name,
            rules,
            url,
            expected,
            page: page || 'example.com',
            type: type || 'main_frame',
            restored,
            expectedBlocking
        })
    )
);

let runtimePassed = 0;
let runtimeFailed = 0;

for (const test of runtimeCases) {
    try {
        for (const rule of test.rules) {
            if (!canCompile(rule)) {
                throw new Error('Rule failed to compile: ' + rule);
            }
        }

        vm.runInContext(
            'loadRules(' + JSON.stringify(test.rules) + ')',
            context
        );

        if (test.restored) {
            const selfie = JSON.parse(JSON.stringify(engine.toSelfie()));
            engine.reset();
            engine.fromSelfie(selfie);
        }

        if (typeof engine.removeParameters !== 'function') {
            throw new Error(
                'Filtering engine does not implement removeParameters'
            );
        }

        const hostname = new URL(test.url).hostname;
        const requestContext = {
            requestURL: test.url,
            requestHostname: hostname,
            requestType: test.type,
            pageHostname: test.page,
            pageDomain: test.page,
            rootHostname: test.page,
            rootDomain: test.page
        };

        const actual = engine.removeParameters(requestContext);

        if (actual !== test.expected) {
            throw new Error(
                'Expected ' + String(test.expected) +
                ', got ' + String(actual)
            );
        }

        if (test.expectedBlocking !== undefined) {
            const actualBlocking = engine.matchString(requestContext);

            if (actualBlocking !== test.expectedBlocking) {
                throw new Error(
                    'Unexpected blocking result: ' +
                    String(actualBlocking)
                );
            }
        }

        console.log('PASS:', test.name);
        runtimePassed++;

    } catch (error) {
        console.log(
            'FAIL:',
            test.name
        );
        console.log('  Reason:', error.message);
        runtimeFailed++;
    }
}

console.log();
console.log('Removeparam runtime tests passed:', runtimePassed);
console.log('Removeparam runtime tests failed:', runtimeFailed);

if (runtimeFailed !== 0) {
    process.exitCode = 1;
}
