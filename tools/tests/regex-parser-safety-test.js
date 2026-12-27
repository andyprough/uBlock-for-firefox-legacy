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

vm.runInContext(`
    sandbox.µBlock.logger = {
        writeOne: function() {}
    };
    sandbox.µBlock.orphanizeString = function(s) {
        return String(s);
    };
`, context);

const engine = vm.runInContext(
    'sandbox.µBlock.staticNetFilteringEngine',
    context
);

const pattern = String.raw`/^https:\/\/[0-9a-z]{6,12}\.(?:com|de|in)(?:\/[a-z]{2,10}){1,3}(?:\?id=\d+)?$/`;

const forumRule = pattern +
    String.raw`$script,xhr,3p,match-case,from=~edu|~gov,to=com|de|in,ipaddress=/^64\.120\.116\.15[34]$/`;

const localRule = forumRule
    .replace('(?:com|de|in)', '(?:com|in)')
    .replace('to=com|de|in', 'to=com|in')
    .replace('ipaddress=/^', 'ipaddress=/');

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
            ['assetKey', 'regex-safety-test']
        ]),
        rows: [],
        select(section) {},
        push(data) {
            this.rows.push(data);
        }
    };

    return {
        accepted: engine.compile(rule, writer),
        rows: writer.rows
    };
}

const rejectedRules = [
    ['Original forum rule', forumRule],

    ['Local uAssets variant', localRule],

    ['Forum rule with comma badfilter',
        forumRule + ',badfilter'],

    ['Forum rule with dollar badfilter',
        forumRule + '$badfilter'],

    ['Unsupported regex-valued IP restriction',
        String.raw`/example\.test/$ipaddress=/^192\.0\.2\.[12]$/`],

    ['Unsupported IP restriction on exception',
        String.raw`@@/example\.test/$ipaddress=/^192\.0\.2\.[12]$/`]
];

console.log('=== UNSUPPORTED FILTER SAFETY ===');

for (const [name, rule] of rejectedRules) {
    const result = compile(rule);

    check(
        name,
        result.accepted === false &&
        result.rows.length === 0
    );
}

console.log('\n=== VALID REGEX COMPATIBILITY ===');

const validRules = [
    ['Ordinary regular expression',
        String.raw`/example\.test/`],

    ['Regular expression with end anchor',
        String.raw`/example\.test$/`],

    ['Regular expression with network options',
        pattern + '$script,xhr,3p'],

    ['Regular expression with escaped dollar',
        String.raw`/price\$123/`],

    ['Regular expression with slash character class',
        String.raw`/[/]$/`],

    ['Regular expression with internal slash and anchor',
        String.raw`/foo/$|bar/`],

    ['Supported regex badfilter',
        pattern + '$script,xhr,3p,badfilter']
];

for (const [name, rule] of validRules) {
    check(name, compile(rule).accepted === true);
}


console.log('\n=== ADDITIONAL REGEX EDGE CASES ===');

const edgeCases = [
    ['Option-shaped text inside character class',
        String.raw`/[/$script,]/`],

    ['Escaped slash before end anchor',
        String.raw`/foo\/$/`],

    ['Escaped slash before option-shaped text',
        String.raw`/foo\/$script,bar|baz/`],

    ['Escaped literal dollar',
        String.raw`/foo\/\$script,bar/`],

    ['Character class followed by actual options',
        String.raw`/[a-z/$script,]+/$script,3p`]
];

for (const [name, rule] of edgeCases) {
    check(name, compile(rule).accepted === true);
}

console.log('\n=== REAL NETWORK MATCHING REGRESSIONS ===');

const control = pattern + '$script,xhr,3p';

const rules = [
    forumRule,
    localRule,
    control
].filter(rule => compile(rule).accepted === true);

vm.runInContext(
    'loadRules(' + JSON.stringify(rules) + ')',
    context
);

function match(url, type) {
    return engine.matchString({
        requestURL: url,
        requestHostname: new URL(url).hostname,
        requestType: type,
        pageHostname: 'sitealpha.test',
        pageDomain: 'sitealpha.test',
        rootHostname: 'sitealpha.test',
        rootDomain: 'sitealpha.test'
    });
}

const matchingCases = [
    ['Unrelated default.css is not blocked',
        'https://example.test/assets/default.css',
        'stylesheet', 0],

    ['Unrelated code.js is not blocked',
        'https://example.test/assets/code.js',
        'script', 0],

    ['Unrelated modern.js is not blocked',
        'https://example.test/assets/modern.js',
        'script', 0],

    ['Valid regex control blocks matching script',
        'https://abcdef.com/abc?id=123',
        'script', 1],

    ['Valid regex control blocks matching XHR',
        'https://abcdef.com/abc?id=123',
        'xmlhttprequest', 1],

    ['Valid regex control does not block stylesheet',
        'https://abcdef.com/abc?id=123',
        'stylesheet', 0]
];

for (const [name, url, type, expected] of matchingCases) {
    check(name, match(url, type) === expected);
}

console.log('\n=== RESULTS ===');
console.log('Passed:', passed);
console.log('Failed:', failed);

if (failed !== 0) {
    process.exitCode = 1;
}
