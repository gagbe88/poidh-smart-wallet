/* Pure logic shared by the browser app and the Node test suite (UMD, no deps).
   Nothing in this file signs, sends, or talks to a wallet. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PoidhLogic = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ---------- Keccak-256 (original Keccak padding, not NIST SHA3) ---------- */
  var RC = [
    0x0000000000000001n,0x0000000000008082n,0x800000000000808an,0x8000000080008000n,
    0x000000000000808bn,0x0000000080000001n,0x8000000080008081n,0x8000000000008009n,
    0x000000000000008an,0x0000000000000088n,0x0000000080008009n,0x000000008000000an,
    0x000000008000808bn,0x800000000000008bn,0x8000000000008089n,0x8000000000008003n,
    0x8000000000008002n,0x8000000000000080n,0x000000000000800an,0x800000008000000an,
    0x8000000080008081n,0x8000000000008080n,0x0000000080000001n,0x8000000080008008n];
  var RHO = [0,1,62,28,27,36,44,6,55,20,3,10,43,25,39,41,45,15,21,8,18,2,61,56,14];
  var PI  = [0,10,20,5,15,16,1,11,21,6,7,17,2,12,22,23,8,18,3,13,14,24,9,19,4];
  var MASK = (1n << 64n) - 1n;
  function rotl(x, n) { n = BigInt(n); return n === 0n ? x : ((x << n) | (x >> (64n - n))) & MASK; }
  function keccakF(s) {
    for (var round = 0; round < 24; round++) {
      var C = [], D = [], B = new Array(25), x, y;
      for (x = 0; x < 5; x++) C[x] = s[x] ^ s[x+5] ^ s[x+10] ^ s[x+15] ^ s[x+20];
      for (x = 0; x < 5; x++) D[x] = C[(x+4)%5] ^ rotl(C[(x+1)%5], 1);
      for (x = 0; x < 5; x++) for (y = 0; y < 5; y++) s[x+5*y] ^= D[x];
      for (x = 0; x < 5; x++) for (y = 0; y < 5; y++) B[PI[x+5*y]] = rotl(s[x+5*y], RHO[x+5*y]);
      for (x = 0; x < 5; x++) for (y = 0; y < 5; y++)
        s[x+5*y] = B[x+5*y] ^ ((~B[(x+1)%5+5*y] & MASK) & B[(x+2)%5+5*y]);
      s[0] ^= RC[round];
    }
  }
  function keccak256(bytes) {
    var rate = 136, s = new Array(25).fill(0n), i, j;
    var padded = Array.from(bytes); padded.push(0x01);
    while (padded.length % rate !== rate - 1) padded.push(0x00);
    padded.push(0x80);
    for (i = 0; i < padded.length; i += rate) {
      for (j = 0; j < rate; j++) {
        var lane = (j / 8) | 0;
        s[lane] ^= BigInt(padded[i+j]) << BigInt(8 * (j % 8));
      }
      keccakF(s);
    }
    var out = [];
    for (i = 0; i < 32; i++) out.push(Number((s[(i/8)|0] >> BigInt(8*(i%8))) & 0xffn));
    return out;
  }
  function utf8(str) { return Array.from(new TextEncoder().encode(str)); }
  function bytesToHex(b) { return b.map(function (x) { return x.toString(16).padStart(2,'0'); }).join(''); }
  function keccak256Hex(str) { return bytesToHex(keccak256(utf8(str))); }
  function selector(sig) { return '0x' + keccak256Hex(sig).slice(0, 8); }

  /* ---------- Minimal ABI encoding (only the shapes this app needs) ---------- */
  function word(hex) { return hex.padStart(64, '0'); }
  function encUint(v) { return word(BigInt(v).toString(16)); }
  function encAddress(a) {
    if (!/^0x[0-9a-fA-F]{40}$/.test(a)) throw new Error('Invalid address: ' + a);
    return word(a.slice(2).toLowerCase());
  }
  function encStringTail(str) {
    var b = utf8(str), hex = bytesToHex(b);
    while (hex.length % 64 !== 0) hex += '00';
    return encUint(b.length) + hex;
  }
  function encodeCreateBounty(open, title, description) {
    var sig = open ? 'createOpenBounty(string,string)' : 'createSoloBounty(string,string)';
    var t = encStringTail(title), d = encStringTail(description);
    return selector(sig) + encUint(64) + encUint(64 + t.length/2) + t + d;
  }
  function encodeAcceptClaim(bountyId, claimId) {
    return selector('acceptClaim(uint256,uint256)') + encUint(bountyId) + encUint(claimId);
  }
  function encodeTransferFrom(from, to, tokenId) {
    return selector('transferFrom(address,address,uint256)') +
      encAddress(from) + encAddress(to) + encUint(tokenId);
  }
  function encodeOwnerOf(tokenId) { return selector('ownerOf(uint256)') + encUint(tokenId); }
  function decodeAddress(hex) {
    if (!hex || hex === '0x' || hex.length < 66) return null;
    return '0x' + hex.slice(-40).toLowerCase();
  }

  /* ---------- Amounts ---------- */
  function ethToWei(amount) {
    var s = String(amount).trim().replace(',', '.');
    if (!/^\d+(\.\d{1,18})?$/.test(s)) throw new Error('Amount must be a decimal ETH value, e.g. 0.005');
    var parts = s.split('.'), whole = parts[0], frac = (parts[1] || '').padEnd(18, '0');
    return (BigInt(whole) * (10n ** 18n) + BigInt(frac || '0')).toString();
  }
  function weiToHex(wei) { return '0x' + BigInt(wei).toString(16); }

  /* ---------- poidh draft URLs ---------- */
  // Drafts are IPFS-pinned JSON shown at https://poidh.xyz/d/<CID>.
  // Observed CID shape: raw-codec CIDv1, "bafkrei" + 52 base32 chars.
  var CID_RE = /^bafkrei[a-z2-7]{52}$/;
  function parseDraftUrl(input) {
    var s = String(input || '').trim();
    if (!s) return { ok: false, error: 'Paste a poidh draft URL first.' };
    if (CID_RE.test(s)) return { ok: true, cid: s };
    var m = s.match(/^https?:\/\/(?:www\.)?poidh\.xyz\/d\/(bafkrei[a-z2-7]{52})\/?(?:[?#].*)?$/i);
    if (m) return { ok: true, cid: m[1].toLowerCase() };
    if (/poidh\.xyz/.test(s)) return { ok: false, error: 'That is a poidh link, but not a draft link. Draft links look like https://poidh.xyz/d/bafkrei…' };
    return { ok: false, error: 'Not a poidh draft URL. Expected https://poidh.xyz/d/bafkrei…' };
  }
  function validateDraft(d) {
    if (!d || typeof d !== 'object') return { ok: false, error: 'Draft data was not JSON.' };
    if (d.type && d.type !== 'poidh-bounty-draft') return { ok: false, error: 'That CID is not a poidh bounty draft.' };
    if (typeof d.title !== 'string' || !d.title.trim()) return { ok: false, error: 'Draft is missing a title.' };
    if (typeof d.description !== 'string') return { ok: false, error: 'Draft is missing a description.' };
    var amount = String(d.amount == null ? '' : d.amount);
    try { ethToWei(amount); } catch (e) { return { ok: false, error: 'Draft amount is not a valid ETH value.' }; }
    return { ok: true, draft: {
      title: d.title.trim().slice(0, 200),
      description: d.description.slice(0, 20000),
      amount: amount,
      chain: ['mainnet','base','arbitrum'].includes(d.chain) ? d.chain : 'base',
      isOpenBounty: !!d.isOpenBounty,
      creator: /^0x[0-9a-fA-F]{40}$/.test(d.creator || '') ? d.creator.toLowerCase() : null,
      album: typeof d.album === 'string' ? d.album : ''
    }};
  }

  /* ---------- Account classification: the heart of this prototype ----------
     PoidhV3 enforces msg.sender == tx.origin, so a pure contract wallet
     (Safe, ERC-4337 account) reverts with ContractsCannotCreateBounties.
     An EIP-7702 delegated EOA keeps the EOA address as tx.origin, so it
     passes the check while still getting smart-account features. On-chain
     signal: eth_getCode returns 0xef0100 || delegateAddress (23 bytes). */
  function classifyAccount(code, capabilities) {
    var c = (code || '0x').toLowerCase();
    var caps = capabilities || {};
    var atomic = !!(caps.atomic && (caps.atomic.status === 'supported' || caps.atomic.status === 'ready'));
    if (c === '0x' || c === '0x0') return { kind: 'eoa', lane: 'direct', atomic: atomic,
      label: 'Plain EOA (no smart-account delegation yet)',
      detail: 'This address can call poidh directly, but it has no smart-account features. Enable EIP-7702 delegation in your wallet to upgrade it in place, same address.' };
    if (c.startsWith('0xef0100') && c.length === 2 + 46) return { kind: 'eip7702', lane: 'direct', atomic: atomic,
      delegate: '0x' + c.slice(8),
      label: 'EIP-7702 smart EOA',
      detail: 'Smart-account features with an EOA address. tx.origin equals msg.sender, so PoidhV3 accepts it directly. No intermediary, no relayer, NFT lands in this same wallet.' };
    return { kind: 'contract', lane: 'delegate', atomic: atomic,
      label: 'Contract wallet (Safe / ERC-4337 style)',
      detail: 'PoidhV3 rejects contract callers (msg.sender != tx.origin). This wallet funds and receives, while a delegate EOA you control makes the poidh calls. See the delegate lane below.' };
  }

  /* Frontend bounty ids on Base include a v2 offset; contract ids do not. */
  function frontendToContractId(frontendId, offset) {
    var n = Number(frontendId);
    if (!Number.isInteger(n) || n < 0) throw new Error('Bounty id must be a whole number.');
    var id = n - offset;
    if (id < 0) throw new Error('That looks like a v2 bounty id. This app only handles v3 bounties.');
    return id;
  }

  /* ---------- Demo lifecycle state machine (mock data, no wallet) ---------- */
  var DEMO_STEPS = ['draft','connect','fund','claims','confirm','nft'];
  function demoReducer(state, action) {
    var s = Object.assign({}, state);
    if (action.type === 'next' && s.step < DEMO_STEPS.length - 1) s.step += 1;
    if (action.type === 'back' && s.step > 0) s.step -= 1;
    if (action.type === 'goto') s.step = Math.max(0, Math.min(DEMO_STEPS.length - 1, action.step));
    if (action.type === 'pick') s.winner = action.claimId;
    if (action.type === 'reset') return { step: 0, winner: null };
    return s;
  }

  return { keccak256Hex, selector, encodeCreateBounty, encodeAcceptClaim,
    encodeTransferFrom, encodeOwnerOf, decodeAddress, ethToWei, weiToHex,
    parseDraftUrl, validateDraft, classifyAccount, frontendToContractId,
    DEMO_STEPS, demoReducer };
});
