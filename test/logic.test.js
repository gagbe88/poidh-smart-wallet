/* Run: node test/logic.test.js  (no dependencies, no network, no wallet) */
'use strict';
const assert = require('assert');
const L = require('../logic.js');
let n = 0;
function ok(name, fn) { fn(); n++; console.log('ok -', name); }

ok('keccak256 empty vector', () =>
  assert.strictEqual(L.keccak256Hex(''),
    'c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470'));
ok('known ERC20 transfer selector', () =>
  assert.strictEqual(L.selector('transfer(address,uint256)'), '0xa9059cbb'));
ok('known ERC721 ownerOf / transferFrom selectors', () => {
  assert.strictEqual(L.selector('ownerOf(uint256)'), '0x6352211e');
  assert.strictEqual(L.selector('transferFrom(address,address,uint256)'), '0x23b872dd');
});
ok('poidh selectors are well formed', () => {
  for (const sig of ['createSoloBounty(string,string)', 'createOpenBounty(string,string)',
                     'acceptClaim(uint256,uint256)'])
    assert.match(L.selector(sig), /^0x[0-9a-f]{8}$/);
  console.log('   createSoloBounty', L.selector('createSoloBounty(string,string)'),
              'createOpenBounty', L.selector('createOpenBounty(string,string)'),
              'acceptClaim', L.selector('acceptClaim(uint256,uint256)'));
});
ok('create bounty encoding shape', () => {
  const data = L.encodeCreateBounty(false, 'Hi', 'There');
  assert.ok(data.startsWith(L.selector('createSoloBounty(string,string)')));
  // selector + 2 offsets + (len+1 word) + (len+1 word) = 4 + 64*6 bytes hex
  assert.strictEqual(data.length, 2 + 8 + 64 * 6);
  assert.ok(data.includes(Buffer.from('Hi').toString('hex')));
});
ok('acceptClaim encoding', () => {
  const d = L.encodeAcceptClaim(622, 42);
  assert.strictEqual(d.length, 2 + 8 + 128);
  assert.ok(d.endsWith('2a'.padStart(64, '0')));
});
ok('ethToWei', () => {
  assert.strictEqual(L.ethToWei('0.005'), '5000000000000000');
  assert.strictEqual(L.ethToWei('1'), '1000000000000000000');
  assert.strictEqual(L.ethToWei('0,001'), '1000000000000000');
  assert.throws(() => L.ethToWei('-1'));
  assert.throws(() => L.ethToWei('0.0000000000000000001'));
  assert.throws(() => L.ethToWei('abc'));
});
ok('parseDraftUrl accepts bounty 1608 example', () => {
  const r = L.parseDraftUrl('https://poidh.xyz/d/bafkreibk5inddzrd6obxrrc4jlih3icpdsoperai7w3a2upak72fhjkgkm');
  assert.deepStrictEqual(r, { ok: true, cid: 'bafkreibk5inddzrd6obxrrc4jlih3icpdsoperai7w3a2upak72fhjkgkm' });
});
ok('parseDraftUrl rejects bounty links and junk', () => {
  assert.strictEqual(L.parseDraftUrl('https://poidh.xyz/base/bounty/1608').ok, false);
  assert.strictEqual(L.parseDraftUrl('https://example.com/d/bafkrei').ok, false);
  assert.strictEqual(L.parseDraftUrl('').ok, false);
  assert.strictEqual(L.parseDraftUrl('https://poidh.xyz/d/short').ok, false);
});
ok('validateDraft', () => {
  const good = L.validateDraft({ type: 'poidh-bounty-draft', title: 'T', description: 'D',
    amount: '0.005', chain: 'base', isOpenBounty: false,
    creator: '0x' + 'a'.repeat(40) });
  assert.strictEqual(good.ok, true);
  assert.strictEqual(good.draft.amount, '0.005');
  assert.strictEqual(L.validateDraft({ title: '', description: 'D', amount: '1' }).ok, false);
  assert.strictEqual(L.validateDraft({ title: 'T', description: 'D', amount: 'x' }).ok, false);
  assert.strictEqual(L.validateDraft(null).ok, false);
});
ok('classifyAccount: plain EOA', () => {
  const c = L.classifyAccount('0x', null);
  assert.strictEqual(c.kind, 'eoa'); assert.strictEqual(c.lane, 'direct');
});
ok('classifyAccount: EIP-7702 delegation designator', () => {
  const code = '0xef0100' + 'ab'.repeat(20);
  const c = L.classifyAccount(code, { atomic: { status: 'supported' } });
  assert.strictEqual(c.kind, 'eip7702'); assert.strictEqual(c.lane, 'direct');
  assert.strictEqual(c.delegate, '0x' + 'ab'.repeat(20));
  assert.strictEqual(c.atomic, true);
});
ok('classifyAccount: contract wallet goes to delegate lane', () => {
  const c = L.classifyAccount('0x6080604052', null);
  assert.strictEqual(c.kind, 'contract'); assert.strictEqual(c.lane, 'delegate');
});
ok('frontendToContractId applies Base offset 986', () => {
  assert.strictEqual(L.frontendToContractId(1608, 986), 622);
  assert.throws(() => L.frontendToContractId(100, 986));
});
ok('demo state machine walks full lifecycle and clamps', () => {
  let s = { step: 0, winner: null };
  for (let i = 0; i < 10; i++) s = L.demoReducer(s, { type: 'next' });
  assert.strictEqual(s.step, L.DEMO_STEPS.length - 1);
  s = L.demoReducer(s, { type: 'pick', claimId: 3 });
  assert.strictEqual(s.winner, 3);
  s = L.demoReducer(s, { type: 'reset' });
  assert.deepStrictEqual(s, { step: 0, winner: null });
});
ok('decodeAddress', () => {
  const hex = '0x' + '0'.repeat(24) + 'ab'.repeat(20);
  assert.strictEqual(L.decodeAddress(hex), '0x' + 'ab'.repeat(20));
  assert.strictEqual(L.decodeAddress('0x'), null);
});

console.log('\n' + n + ' tests passed');
