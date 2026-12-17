/* poidh Smart frontend.
   Safety rules enforced here:
   - No transaction is ever sent automatically. Every write needs a button
     click, a confirmation dialog with an explicit checkbox, and then a
     signature inside the user's own wallet.
   - No keys, seed phrases or funds ever touch this page or any server.
     There is no backend at all. */
(function () {
  'use strict';
  var L = window.PoidhLogic, CFG = window.POIDH_CONFIG;
  var $ = function (id) { return document.getElementById(id); };
  var state = { provider: null, walletName: null, account: null, chainId: null,
                classification: null, draftLoaded: false, nftOwner: null };

  /* Single clear loading/status state for the whole page. */
  var statusTimer = null;
  function setStatus(msg, sticky) {
    var el = $('status');
    if (!msg) { el.hidden = true; return; }
    el.textContent = msg; el.hidden = false;
    clearTimeout(statusTimer);
    if (!sticky) statusTimer = setTimeout(function () { el.hidden = true; }, 6000);
  }
  function short(a) { return a ? a.slice(0, 6) + '…' + a.slice(-4) : '—'; }
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) {
    return { '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]; }); }

  /* Menu closes on navigation (mobile). */
  var nav = $('mainNav'), menuBtn = $('menuBtn');
  menuBtn.addEventListener('click', function () {
    var open = nav.classList.toggle('open');
    menuBtn.setAttribute('aria-expanded', String(open));
  });
  nav.addEventListener('click', function (e) {
    if (e.target.tagName === 'A') { nav.classList.remove('open'); menuBtn.setAttribute('aria-expanded', 'false'); }
  });

  /* ---------- Step 1: draft ---------- */
  function showDraft(d, sourceLabel) {
    $('fTitle').value = d.title;
    $('fDesc').value = d.description;
    $('fAmount').value = d.amount;
    $('fType').value = d.isOpenBounty ? 'open' : 'solo';
    $('fCreator').textContent = d.creator || 'not in draft';
    $('draftForm').hidden = false;
    $('draftError').hidden = true;
    state.draftLoaded = true;
    setStatus(sourceLabel + ' Review it below, then connect your wallet.');
    refreshChecklist();
  }
  function draftFail(msg) {
    var e = $('draftError'); e.textContent = msg; e.hidden = false;
    setStatus(null); refreshChecklist();
  }
  async function loadDraft() {
    var parsed = L.parseDraftUrl($('draftUrl').value);
    if (!parsed.ok) return draftFail(parsed.error);
    setStatus('Loading draft from IPFS…', true);
    var lastErr = 'gateways unreachable';
    for (var i = 0; i < CFG.ipfsGateways.length; i++) {
      try {
        var ctrl = new AbortController();
        var t = setTimeout(function () { ctrl.abort(); }, 12000);
        var r = await fetch(CFG.ipfsGateways[i] + parsed.cid, { signal: ctrl.signal });
        clearTimeout(t);
        if (!r.ok) { lastErr = 'gateway returned ' + r.status; continue; }
        var json = await r.json();
        var v = L.validateDraft(json);
        if (!v.ok) return draftFail(v.error + ' You can still type the bounty in manually below.');
        if (v.draft.chain !== 'base') {
          return draftFail('This draft targets ' + v.draft.chain + '. This prototype runs on Base; the same flow applies once the chain config is switched. You can edit the fields manually to preview it.');
        }
        return showDraft(v.draft, 'Draft loaded from IPFS.');
      } catch (err) { lastErr = err.name === 'AbortError' ? 'gateway timed out' : 'network error'; }
    }
    draftFail('Could not load that draft (' + lastErr + '). Check the link, try again, or type the bounty in manually. Nothing was sent anywhere.');
    $('draftForm').hidden = false;
  }
  $('loadDraft').addEventListener('click', loadDraft);
  $('useExample').addEventListener('click', function () {
    $('draftUrl').value = CFG.exampleDraftUrl; loadDraft();
  });
  $('manualDraft').addEventListener('click', function () {
    showDraft({ title: '', description: '', amount: '0.005', isOpenBounty: false, creator: null },
      'Manual entry.');
    $('fTitle').focus();
  });
  ['fTitle','fDesc','fAmount','fType'].forEach(function (id) {
    $(id).addEventListener('input', refreshChecklist);
  });

  /* ---------- Step 2: wallet (EIP-6963 discovery) ---------- */
  var discovered = [];
  function renderWallets() {
    var list = $('walletList');
    if (!discovered.length) {
      list.innerHTML = '<p class="muted">No wallet found in this browser yet. Install or unlock a wallet (for example MetaMask, Coinbase Wallet, or a Safe signer), then reload. The demo below works with no wallet at all.</p>';
      return;
    }
    list.innerHTML = '';
    discovered.forEach(function (w) {
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'btn wallet-btn';
      if (w.info.icon) { var img = document.createElement('img'); img.src = w.info.icon; img.alt = ''; b.appendChild(img); }
      b.appendChild(document.createTextNode('Connect ' + w.info.name));
      b.addEventListener('click', function () { connect(w); });
      list.appendChild(b);
    });
  }
  window.addEventListener('eip6963:announceProvider', function (e) {
    if (!discovered.some(function (w) { return w.info.uuid === e.detail.info.uuid; })) {
      discovered.push(e.detail); renderWallets();
    }
  });
  window.dispatchEvent(new Event('eip6963:requestProvider'));
  setTimeout(function () {
    if (!discovered.length && window.ethereum) {
      discovered.push({ info: { name: 'Browser wallet', uuid: 'injected' }, provider: window.ethereum });
    }
    renderWallets();
  }, 600);

  async function connect(w) {
    try {
      setStatus('Waiting for ' + w.info.name + '… approve the connection in your wallet.', true);
      var accounts = await w.provider.request({ method: 'eth_requestAccounts' });
      if (!accounts || !accounts.length) throw new Error('No account returned.');
      state.provider = w.provider; state.walletName = w.info.name;
      state.account = accounts[0].toLowerCase();
      await refreshWallet();
      setStatus('Connected ' + short(state.account) + ' via ' + w.info.name + '.');
    } catch (err) {
      setStatus(null);
      alert('Connection failed: ' + (err.message || err) + '\nNothing was signed or sent.');
    }
  }
  async function refreshWallet() {
    if (!state.provider) return;
    var p = state.provider;
    state.chainId = parseInt(await p.request({ method: 'eth_chainId' }), 16);
    var code = '0x', caps = null, capNote = '';
    try { code = await p.request({ method: 'eth_getCode', params: [state.account, 'latest'] }); }
    catch (e) { capNote = 'Could not read account code on this network. '; }
    try {
      var all = await p.request({ method: 'wallet_getCapabilities', params: [state.account] });
      caps = all && all[CFG.chainIdHex];
      capNote += caps ? 'EIP-5792 capabilities reported for Base.' : 'No EIP-5792 capabilities reported for Base.';
    } catch (e) { capNote += 'Wallet does not expose EIP-5792 capabilities (wallet_getCapabilities).'; }
    state.classification = L.classifyAccount(code, caps);
    $('walletState').hidden = false;
    $('wAddress').textContent = state.account;
    $('wChain').textContent = state.chainId === CFG.chainId ? 'Base (8453) ✓'
      : 'Chain ' + state.chainId + ' — switch to Base (8453)';
    $('switchBase').hidden = state.chainId === CFG.chainId;
    $('wKind').textContent = state.classification.label +
      (state.classification.delegate ? ' → delegate ' + short(state.classification.delegate) : '');
    $('wLane').textContent = state.classification.lane === 'direct'
      ? 'Direct: your wallet calls poidh itself'
      : 'Delegate: smart wallet funds/receives, your delegate EOA calls poidh';
    $('wDetail').textContent = state.classification.detail;
    $('wCaps').textContent = capNote + (state.classification.atomic
      ? ' Atomic batching (wallet_sendCalls) is available.' : '');
    $('createDelegate').hidden = state.classification.lane !== 'delegate';
    $('createDirect').hidden = state.classification.lane === 'delegate';
    refreshChecklist();
  }
  $('switchBase').addEventListener('click', async function () {
    try {
      await state.provider.request({ method: 'wallet_switchEthereumChain',
        params: [{ chainId: CFG.chainIdHex }] });
      await refreshWallet();
    } catch (err) { alert('Could not switch network: ' + (err.message || err)); }
  });
  $('disconnect').addEventListener('click', function () {
    state.provider = null; state.account = null; state.classification = null;
    $('walletState').hidden = true; setStatus('Disconnected from this page. Your wallet itself is untouched.');
    refreshChecklist();
  });

  /* ---------- Confirmation dialog: the only path to a signature ---------- */
  var pendingTx = null;
  function confirmTx(title, rowsHtml, tx) {
    $('confirmTitle').textContent = title;
    $('confirmBody').innerHTML = rowsHtml;
    $('confirmCheck').checked = false;
    $('confirmGo').disabled = true;
    pendingTx = tx;
    $('confirmDialog').showModal();
  }
  $('confirmCheck').addEventListener('change', function () {
    $('confirmGo').disabled = !$('confirmCheck').checked;
  });
  $('confirmCancel').addEventListener('click', function () {
    pendingTx = null; $('confirmDialog').close(); setStatus('Cancelled. Nothing was sent.');
  });
  $('confirmGo').addEventListener('click', async function () {
    var tx = pendingTx; pendingTx = null; $('confirmDialog').close();
    if (!tx) return;
    try {
      setStatus('Waiting for your signature in ' + state.walletName + '…', true);
      var hash = await state.provider.request({ method: 'eth_sendTransaction', params: [tx] });
      setStatus('Transaction sent. It is final only once mined — check Basescan.');
      return hash;
    } catch (err) {
      setStatus(null);
      alert('Transaction not sent: ' + (err.message || err));
      return null;
    }
  });
  function txRows(rows) {
    return '<dl class="kv">' + rows.map(function (r) {
      return '<div><dt>' + esc(r[0]) + '</dt><dd class="mono">' + esc(r[1]) + '</dd></div>';
    }).join('') + '</dl>';
  }
  function requireReady() {
    if (!state.provider || !state.account) { alert('Connect your wallet first (step 2).'); return false; }
    if (state.chainId !== CFG.chainId) { alert('Switch your wallet to Base (8453) first.'); return false; }
    return true;
  }

  /* ---------- Step 3: create & fund ---------- */
  function readForm() {
    return { title: $('fTitle').value.trim(), description: $('fDesc').value.trim(),
             amount: $('fAmount').value.trim(), open: $('fType').value === 'open' };
  }
  function refreshChecklist() {
    var f = readForm(), items = [];
    items.push([state.draftLoaded && f.title && f.description, 'Draft loaded with title and description']);
    var amountOk = false;
    try { amountOk = BigInt(L.ethToWei(f.amount)) >= BigInt(L.ethToWei(CFG.minBountyEth)); } catch (e) {}
    items.push([amountOk, 'Reward at least ' + CFG.minBountyEth + ' ETH']);
    items.push([!!state.account, 'Wallet connected' + (state.account ? ' (' + short(state.account) + ')' : '')]);
    items.push([state.chainId === CFG.chainId, 'On Base (8453)']);
    if (state.classification) items.push([true, 'Lane: ' + state.classification.label]);
    $('createChecklist').innerHTML = items.map(function (i) {
      return '<li class="' + (i[0] ? 'ok' : '') + '">' + esc(i[1]) + '</li>';
    }).join('');
  }
  refreshChecklist();

  $('createBtn').addEventListener('click', function () {
    if (!requireReady()) return;
    var f = readForm();
    if (!f.title || !f.description) return alert('Load a draft or fill in title and description first.');
    var wei;
    try { wei = L.ethToWei(f.amount); } catch (e) { return alert(e.message); }
    if (BigInt(wei) < BigInt(L.ethToWei(CFG.minBountyEth)))
      return alert('Minimum bounty on Base is ' + CFG.minBountyEth + ' ETH.');

    if (state.classification.lane === 'delegate') {
      var delegate = $('delegateAddress').value.trim().toLowerCase();
      if (!/^0x[0-9a-f]{40}$/.test(delegate))
        return alert('Enter your delegate EOA address first. It must be a wallet only you control.');
      if (delegate === state.account)
        return alert('Delegate must be a different address from the contract wallet.');
      // Step A of the delegate lane: smart wallet funds the delegate.
      // The delegate then creates the bounty from its own wallet session.
      confirmTx('Fund your delegate (step 1 of 2)', txRows([
        ['From (smart wallet)', state.account],
        ['To (your delegate EOA)', delegate],
        ['Amount', f.amount + ' ETH + add a small gas buffer in your wallet if needed'],
        ['Then', 'Reconnect here with the delegate wallet and create the bounty; it becomes the issuer'],
        ['Network', 'Base (8453)']
      ]) + '<p class="warn">This sends ETH to your delegate. Only continue if that address is a wallet only you control.</p>',
      { from: state.account, to: delegate, value: L.weiToHex(wei) });
      return;
    }
    var data = L.encodeCreateBounty(f.open, f.title, f.description);
    confirmTx('Create & fund bounty', txRows([
      ['From', state.account],
      ['Contract (PoidhV3, Base)', CFG.coreContract],
      ['Function', f.open ? 'createOpenBounty(string,string)' : 'createSoloBounty(string,string)'],
      ['Title', f.title],
      ['Reward locked in poidh escrow', f.amount + ' ETH'],
      ['Network', 'Base (8453)']
    ]) + '<p class="muted small">Verify the contract address on Basescan before signing. ' +
      'The reward stays in the poidh contract until you accept a claim or cancel; poidh takes 2.5% on payout.</p>',
    { from: state.account, to: CFG.coreContract, value: L.weiToHex(wei), data: data });
  });

  /* ---------- Step 4: manage ---------- */
  function contractBountyId() {
    return L.frontendToContractId($('mBountyId').value.trim(), CFG.frontendIdOffset);
  }
  $('mBountyId').addEventListener('input', function () {
    var el = $('mContractId');
    if (!$('mBountyId').value.trim()) { el.textContent = ''; return; }
    try { el.textContent = 'Contract bounty id: ' + contractBountyId() +
      ' (frontend id minus Base offset ' + CFG.frontendIdOffset + ')'; }
    catch (e) { el.textContent = e.message; }
  });
  $('acceptBtn').addEventListener('click', function () {
    if (!requireReady()) return;
    var bountyId, claimId = $('mClaimId').value.trim();
    try { bountyId = contractBountyId(); } catch (e) { return alert(e.message); }
    if (!/^\d+$/.test(claimId)) return alert('Enter the winning claim id.');
    confirmTx('Confirm winning claim', txRows([
      ['From (issuer)', state.account],
      ['Contract (PoidhV3, Base)', CFG.coreContract],
      ['Function', 'acceptClaim(uint256,uint256)'],
      ['Contract bounty id', String(bountyId)],
      ['Claim id', claimId],
      ['Effect', 'Claimant is paid from escrow minus 2.5% poidh fee; claim NFT transfers to the issuer']
    ]) + '<p class="warn">This is final. Double-check the bounty and claim ids on poidh.xyz first.</p>',
    { from: state.account, to: CFG.coreContract,
      data: L.encodeAcceptClaim(bountyId, claimId) });
  });

  $('nftCheckBtn').addEventListener('click', async function () {
    if (!requireReady()) return;
    var tokenId = $('nftTokenId').value.trim();
    if (!/^\d+$/.test(tokenId)) return alert('Enter the claim NFT token id.');
    try {
      setStatus('Reading NFT owner from Base…', true);
      var res = await state.provider.request({ method: 'eth_call', params: [
        { to: CFG.nftContract, data: L.encodeOwnerOf(tokenId) }, 'latest'] });
      state.nftOwner = L.decodeAddress(res);
      var el = $('nftResult'); el.hidden = false;
      el.innerHTML = state.nftOwner
        ? 'Token ' + esc(tokenId) + ' is owned by <span class="mono">' + esc(state.nftOwner) + '</span>' +
          (state.nftOwner === state.account ? ' — that is your connected wallet. Delivery complete.' : '.')
        : 'No owner returned. The token may not exist yet, or the claim has not been accepted.';
      $('nftForward').hidden = !(state.nftOwner && state.account && state.nftOwner === state.account &&
        state.classification && state.classification.lane === 'delegate');
      setStatus(null);
    } catch (err) {
      setStatus(null);
      alert('Owner check failed: ' + (err.message || err));
    }
  });
  $('nftForwardBtn').addEventListener('click', function () {
    var smart = prompt('Paste your smart wallet address (the NFT destination):');
    if (!smart) return;
    smart = smart.trim().toLowerCase();
    if (!/^0x[0-9a-f]{40}$/.test(smart)) return alert('That is not a valid address.');
    var tokenId = $('nftTokenId').value.trim();
    confirmTx('Forward NFT to smart wallet', txRows([
      ['From (delegate)', state.account],
      ['NFT contract', CFG.nftContract],
      ['Token id', tokenId],
      ['To (smart wallet)', smart]
    ]), { from: state.account, to: CFG.nftContract,
          data: L.encodeTransferFrom(state.account, smart, tokenId) });
  });

  /* ---------- Demo lifecycle (mock data only) ---------- */
  var demo = { step: 0, winner: 2 };
  var DEMO_LABELS = ['Draft','Connect','Create & fund','Claims','Confirm winner','NFT delivered'];
  var DEMO_CLAIMS = [
    { id: 1, name: 'City of Base, first pass', by: '0x1111…aaaa', img: 'missing-1.png' },
    { id: 2, name: 'Global Base economy map', by: '0x2222…bbbb', img: 'missing-2.png' },
    { id: 3, name: 'Onchain skyline timelapse', by: '0x3333…cccc', img: 'missing-3.png' }
  ];
  function imgFallback(name) {
    return '<div class="img-fallback" role="img" aria-label="Preview unavailable for ' +
      esc(name) + '">' + esc(name) + '<br><span class="small">preview unavailable, claim still valid</span></div>';
  }
  function renderDemo() {
    $('demoSteps').innerHTML = DEMO_LABELS.map(function (label, i) {
      var cls = i === demo.step ? 'on' : (i < demo.step ? 'done' : '');
      return '<li class="' + cls + '">' + (i + 1) + '. ' + label + '</li>';
    }).join('');
    var b = $('demoBody'), winner = DEMO_CLAIMS.find(function (c) { return c.id === demo.winner; });
    var bodies = [
      '<h3>1. Paste the draft</h3><p class="mono">https://poidh.xyz/d/bafkreibk5inddzrd6obxrrc4jlih3icpdsoperai7w3a2upak72fhjkgkm</p>' +
      '<p><strong>Visualize the global Base economy</strong> · 0.004 ETH · open bounty · Base (real draft, read live from IPFS in step 1). This demo walks a solo copy so winner confirmation is one signature; open bounties with co-funders resolve by contributor vote.</p>',
      '<h3>2. Connect a smart wallet</h3><p>Detected: <strong>EIP-7702 smart EOA</strong> <span class="mono">0x7702…beef</span> on Base. ' +
      'tx.origin equals msg.sender, so PoidhV3 accepts it directly. No intermediary. (A Safe would be routed to the delegate lane instead.)</p>',
      '<h3>3. Create &amp; fund</h3><p>One signature: <code>createSoloBounty(title, description)</code> with 0.004 ETH to the existing PoidhV3 contract. ' +
      'Reward sits in poidh escrow. <span class="badge">simulated tx 0xdemo…create</span></p>',
      '<h3>4. Claims arrive (3 claims)</h3><p>Pick a winner. Broken previews fall back to a labelled tile, never a blank box.</p>' +
      '<div class="claims">' + DEMO_CLAIMS.map(function (c) {
        return '<div class="claim' + (c.id === demo.winner ? ' picked' : '') + '">' +
          '<img src="' + c.img + '" alt="" onerror="this.outerHTML=window.__imgFallback(\'' + esc(c.name) + '\')">' +
          '<p><strong>' + esc(c.name) + '</strong><br><span class="muted small">claim ' + c.id + ' · ' + c.by + '</span></p>' +
          '<button type="button" class="btn' + (c.id === demo.winner ? ' primary' : '') +
          '" data-pick="' + c.id + '">' + (c.id === demo.winner ? 'Selected winner' : 'Pick as winner') + '</button></div>';
      }).join('') + '</div>',
      '<h3>5. Confirm the winner</h3><p>Issuer signs <code>acceptClaim(bountyId, ' + demo.winner + ')</code>. ' +
      'Claimant <span class="mono">' + winner.by + '</span> is paid 0.004 ETH minus poidh\'s 2.5% fee. ' +
      '<span class="badge">simulated tx 0xdemo…accept</span></p>',
      '<h3>6. NFT delivered</h3><p>Claim NFT #' + demo.winner + ' now belongs to the smart wallet <span class="mono">0x7702…beef</span>. ' +
      'In the delegate lane this step is an explicit <code>transferFrom</code> from delegate to smart wallet, verified with <code>ownerOf</code>. ' +
      'Lifecycle complete, contracts unchanged, nobody custodied anything.</p>'
    ];
    b.innerHTML = bodies[demo.step];
    b.querySelectorAll('[data-pick]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        demo = L.demoReducer(demo, { type: 'pick', claimId: Number(btn.dataset.pick) });
        renderDemo();
      });
    });
    $('demoBack').disabled = demo.step === 0;
    $('demoNext').textContent = demo.step === DEMO_LABELS.length - 1 ? 'Done' : 'Next';
    $('demoNext').disabled = demo.step === DEMO_LABELS.length - 1;
  }
  window.__imgFallback = imgFallback;
  $('demoNext').addEventListener('click', function () { demo = L.demoReducer(demo, { type: 'next' }); renderDemo(); });
  $('demoBack').addEventListener('click', function () { demo = L.demoReducer(demo, { type: 'back' }); renderDemo(); });
  $('demoReset').addEventListener('click', function () { demo = { step: 0, winner: 2 }; renderDemo(); });
  renderDemo();
})();
