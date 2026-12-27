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
    console: { log() {}, error() {} }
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
    sandbox.µBlock.arrayFrom = Array.from;
`, context);

const engine = vm.runInContext(
    'sandbox.µBlock.staticNetFilteringEngine',
    context
);

const URI = vm.runInContext(
    'sandbox.µBlock.URI',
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
            ['assetKey', 'removeparam-destination-entity-test']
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

function destination(scope) {
    return globalRule + ',to=' + scope;
}

const positive = destination('amazon.*');
const negative = destination('~amazon.*');
const multiLabel = destination('shop.amazon.*');

const mixed =
    destination('aboutamazon.com|amazon.*|amzn.to');

const originScoped =
    positive + ',domain=sitealpha.*';

const namedException =
    '@@*$removeparam=probe,to=amazon.*';

const blanketException =
    '@@*$removeparam,to=amazon.*';

const realCampaignRule =
    '$removeparam=asc_campaign,to=aboutamazon.com|amazon.*|amzn.to';

const realProductRule =
    '||amazon.*/dp/$doc,removeparam=ref_,' +
    'to=amazon.*|amazon.ae|amazon.ca|amazon.cn|' +
    'amazon.co.jp|amazon.co.uk|amazon.com|' +
    'amazon.com.au|amazon.de|amazon.in|' +
    'amazon.nl|amazon.sg';

console.log('Existing entity-origin tests: 69 passed');

console.log('\n=== ENTITY DESTINATION RUNTIME TESTS ===');

const cases = [
    [
        'Entity root .com',
        [positive], 'amazon.com', true
    ],
    [
        'Entity root .de',
        [positive], 'amazon.de', true
    ],
    [
        'Entity subdomain .net',
        [positive], 'cdn.amazon.net', true
    ],
    [
        'Entity multi-label public suffix .co.uk',
        [positive], 'www.amazon.co.uk', true
    ],
    [
        'Entity multi-label public suffix .com.br',
        [positive], 'cdn.amazon.com.br', true
    ],
    [
        'Reject lookalike entity',
        [positive], 'notamazon.com', false
    ],
    [
        'Reject unrelated nested hostname',
        [positive], 'amazon.example.com', false
    ],
    [
        'Reject misleading hostname suffix',
        [positive], 'amazon.com.evil.test', false
    ],
    [
        'Entity hostname case normalization',
        [positive], 'AMAZON.COM', true
    ],
    [
        'Entity absolute DNS hostname',
        [positive], 'amazon.com.', true
    ],
    [
        'Multi-label entity matches',
        [multiLabel], 'shop.amazon.com', true
    ],
    [
        'Multi-label entity matches descendant',
        [multiLabel], 'cdn.shop.amazon.co.uk', true
    ],
    [
        'Multi-label entity excludes sibling',
        [multiLabel], 'other.amazon.com', false
    ],
    [
        'Multi-label entity excludes unrelated domain',
        [multiLabel], 'shop.amazon.evil.com', false
    ],
    [
        'Negative entity excludes root',
        [negative], 'amazon.com', false
    ],
    [
        'Negative entity excludes subdomain',
        [negative], 'cdn.amazon.co.uk', false
    ],
    [
        'Negative entity permits unrelated hostname',
        [negative], 'example.com', true
    ],
    [
        'Negative entity protects absolute DNS hostname',
        [negative], 'amazon.com.', false
    ],
    [
        'Mixed scope matches ordinary hostname',
        [mixed], 'aboutamazon.com', true
    ],
    [
        'Mixed scope matches entity',
        [mixed], 'www.amazon.co.uk', true
    ],
    [
        'Mixed scope matches second ordinary hostname',
        [mixed], 'amzn.to', true
    ],
    [
        'Mixed scope excludes unrelated hostname',
        [mixed], 'example.com', false
    ],
    [
        'Negative ordinary hostname overrides positive entity',
        [destination('amazon.*|~amazon.co.uk')],
        'www.amazon.co.uk', false
    ],
    [
        'Negative entity overrides positive ordinary hostname',
        [destination('amazon.com|~amazon.*')],
        'amazon.com', false
    ],
    [
        'Negative parent entity overrides positive child entity',
        [destination('shop.amazon.*|~amazon.*')],
        'shop.amazon.com', false
    ],
    [
        'Origin and destination entity restrictions both match',
        [originScoped], 'amazon.com', true,
        { page: 'sitealpha.test', type: 'script' }
    ],
    [
        'Destination entity honors origin restriction',
        [originScoped], 'amazon.com', false,
        { page: 'sitebeta.test', type: 'script' }
    ],
    [
        'Origin match does not override destination restriction',
        [originScoped], 'example.com', false,
        { page: 'sitealpha.test', type: 'script' }
    ],
    [
        'Entity named exception protects parameter',
        [globalRule, namedException],
        'amazon.com', false
    ],
    [
        'Entity blanket exception protects parameters',
        [globalRule, blanketException],
        'www.amazon.co.uk', false
    ],
    [
        'Important removal overrides entity blanket exception',
        [globalRule + ',important', blanketException],
        'amazon.com', true
    ],
    [
        'Badfilter disables entity destination removal',
        [positive, positive + ',badfilter'],
        'amazon.com', false
    ],
    [
        'Restored entity destination matches',
        [positive], 'www.amazon.co.uk', true,
        { restore: true }
    ],
    [
        'Restored negative entity remains protected',
        [negative], 'www.amazon.co.uk', false,
        { restore: true }
    ],
    [
        'Restored entity blanket exception remains effective',
        [globalRule, blanketException],
        'amazon.com', false,
        { restore: true }
    ],
    [
        'Actual uAssets campaign rule',
        [realCampaignRule], 'amazon.co.uk', true,
        { parameter: 'asc_campaign' }
    ],
    [
        'Actual uAssets product rule matches document',
        [realProductRule], 'www.amazon.co.uk', true,
        { parameter: 'ref_', requestPath: '/dp/product' }
    ],
    [
        'Actual uAssets product rule excludes unrelated host',
        [realProductRule], 'amazon.example.com', false,
        { parameter: 'ref_', requestPath: '/dp/product' }
    ],
    [
        'Actual uAssets product rule excludes script',
        [realProductRule], 'amazon.com', false,
        {
            parameter: 'ref_',
            requestPath: '/dp/product',
            type: 'script'
        }
    ],
    [
        'Actual uAssets product rule respects path restriction',
        [realProductRule], 'amazon.com', false,
        { parameter: 'ref_', requestPath: '/other/product' }
    ],
    [
        'Public suffix alone does not identify entity',
        [destination('co.*')], 'co.uk', false
    ],
    [
        'Entity removal does not block script',
        [positive], 'amazon.com', true,
        { type: 'script', networkResult: 0 }
    ],
    [
        'Restored entity exception preserves independent blocking',
        [globalRule, blanketException, '||amazon.com^$script'],
        'amazon.com', false,
        { type: 'script', networkResult: 1, restore: true }
    ]
];


cases.push(
    [
        'IP address does not become a DNS entity',
        [destination('127.*')],
        '127.0.0.1', false
    ],
    [
        'Negative entity does not exclude an IP address',
        [destination('~127.*')],
        '127.0.0.1', true
    ],
    [
        'Ordinary exact IP destination still matches',
        [destination('127.0.0.1')],
        '127.0.0.1', true
    ]
);

for (const test of cases) {
    const [
        name,
        rules,
        hostname,
        changed,
        options = {}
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

        if (options.restore) {
            const selfie = JSON.parse(
                JSON.stringify(engine.toSelfie())
            );

            engine.reset();
            engine.fromSelfie(selfie);
        }

        const page = options.page || 'sitealpha.test';
        const pageDomain =
            URI.domainFromHostname(page) || page;

        const parameter = options.parameter || 'probe';

        const base = 'https://' + hostname +
            (options.requestPath || '/');

        const requestContext = {
            requestURL: base + '?' + parameter +
                '=123&keep=456',
            requestHostname: hostname,
            requestType: options.type || 'main_frame',
            pageHostname: page,
            pageDomain,
            rootHostname: page,
            rootDomain: pageDomain
        };

        const expected = changed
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

        if (options.networkResult !== undefined) {
            const result = engine.matchString(requestContext);

            if (result !== options.networkResult) {
                throw new Error(
                    'Expected network result ' +
                    options.networkResult + ', got ' + result
                );
            }
        }

        check(name, true);

    } catch (error) {
        check(name, false);
        console.log('  Reason:', error.message);
    }
}

console.log('\n=== ENTITY SYNTAX SAFETY TESTS ===');

const rejected = [
    '*$script,to=amazon.*',
    '@@*$script,to=amazon.*',
    '||amazon.com^$to=amazon.*',
    destination('amazon.*.com'),
    destination('*'),
    destination('.*'),
    destination('amazon.**'),
    destination('ama*zon.*'),
    destination('*.amazon.*'),
    destination('~.*'),
    destination('amazon..*'),
    destination('amazon.-shop.*'),
    destination('amazon.*|'),
    positive + ',to=example.com'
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

console.log('\n=== RESULTS ===');
console.log('Passed:', passed);
console.log('Failed:', failed);

if (failed !== 0) {
    process.exitCode = 1;
}
