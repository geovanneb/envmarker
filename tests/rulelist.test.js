// Long rule lists on the options page (20/12/2026): search, the reminder
// filter, bulk changes and unsaved-change detection, without a page.
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../app/scripts/rulelist.js');

const rule = (uuid, name, address, reminder = null) => ({uuid, name, address, color: 'rgba(0,0,0,1)', fontSize: 'auto', position: '1', reminder});
const RULES = [
  rule('a', 'PRODUCTION BILLING', 'billing.acme.example', {enabled: true, message: 'Live data.'}),
  rule('b', 'STAGING BILLING', 'staging.billing.acme.example'),
  rule('c', 'PRODUCTION CRM', 'crm.acme.example', {enabled: true, message: ''}),
  rule('d', 'QA CRM', 'qa.crm.acme.example', {enabled: false, message: 'Kept while off.'}),
];

test('search matches the name or the address, ignoring case and outer spaces', () => {
  assert.deepEqual(L.visible(RULES, '  production ', 'all'), ['a', 'c']);
  assert.deepEqual(L.visible(RULES, 'QA.CRM', 'all'), ['d']);
  assert.deepEqual(L.visible(RULES, '', 'all'), ['a', 'b', 'c', 'd']);
});

test('the filter goes by the switch: a message kept while off does not count as on', () => {
  assert.deepEqual(L.visible(RULES, '', 'on'), ['a', 'c']);
  assert.deepEqual(L.visible(RULES, '', 'off'), ['b', 'd']);
  assert.deepEqual(L.visible(RULES, '', 'anything'), ['a', 'b', 'c', 'd'], 'an unknown filter shows everything');
});

test('chip counts follow the search', () => {
  assert.deepEqual(L.counts(RULES, ''), {all: 4, on: 2, off: 2});
  assert.deepEqual(L.counts(RULES, 'crm'), {all: 2, on: 1, off: 1});
});

test('bulk on and off keep the message; off without a message leaves no reminder', () => {
  assert.deepEqual(L.applyBulk(RULES[3], {type: 'on'}), {enabled: true, message: 'Kept while off.'});
  assert.deepEqual(L.applyBulk(RULES[0], {type: 'off'}), {enabled: false, message: 'Live data.'});
  assert.equal(L.applyBulk(RULES[2], {type: 'off'}), null);
  assert.equal(L.changes(RULES[0], {type: 'on'}), false, 'already on');
  assert.equal(L.changes(RULES[1], {type: 'off'}), false, 'already off');
  assert.equal(L.changes(RULES[1], {type: 'on'}), true);
});

test('a bulk message is cleaned like the dialog shows it, and can turn the reminder on', () => {
  const long = 'Line one\nline two ' + 'x'.repeat(200);
  const next = L.applyBulk(RULES[1], {type: 'message', message: long, alsoOn: true});
  assert.equal(next.enabled, true);
  assert.equal(next.message.length, 140);
  assert.equal(next.message.includes('\n'), false);
  assert.deepEqual(L.applyBulk(RULES[1], {type: 'message', message: 'Hi', alsoOn: false}), {enabled: false, message: 'Hi'});
  assert.equal(L.applyBulk(RULES[1], {type: 'message', message: '   ', alsoOn: false}), null, 'an empty message on an off rule removes the reminder');
  assert.equal(L.changes(RULES[0], {type: 'message', message: ' Live data. ', alsoOn: true}), false, 'same message, already on');
});

test('the bulk field warns how many own messages it would replace and starts from a shared one', () => {
  assert.equal(L.replacedMessages(RULES, 'New'), 2);
  assert.equal(L.replacedMessages(RULES, 'Live data.'), 1);
  assert.equal(L.sharedMessage([RULES[0], RULES[1]]), 'Live data.');
  assert.equal(L.sharedMessage([RULES[0], RULES[3]]), '', 'different messages: start empty');
  assert.equal(L.sharedMessage([RULES[1]]), '');
});

test('Shift+click selects the rows between two rows of the list', () => {
  assert.deepEqual(L.range(['a', 'b', 'c', 'd'], 'c', 'a'), ['a', 'b', 'c']);
  assert.deepEqual(L.range(['a', 'b'], 'a', 'zzz'), [], 'a row outside the list selects nothing');
});

test('unsaved detection: any edit changes the snapshot, a message kept while off counts, order counts', () => {
  const base = L.snapshot(RULES);
  assert.equal(L.snapshot(RULES.map((r) => ({...r}))), base);
  assert.notEqual(L.snapshot([{...RULES[0], name: 'X'}, ...RULES.slice(1)]), base);
  assert.notEqual(L.snapshot([RULES[0], RULES[1], RULES[2], {...RULES[3], reminder: null}]), base);
  assert.notEqual(L.snapshot([RULES[1], RULES[0], RULES[2], RULES[3]]), base);
  assert.notEqual(L.snapshot([...RULES, rule('e', '', '')]), base, 'an empty new row is a change too');
});
