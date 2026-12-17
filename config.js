/* Configuration. Every address here must be re-verified on Basescan before
   any real transaction. Sources are cited in README.md ("Sources").
   This app never sends a transaction automatically: every write below is
   only reachable from an explicit button click plus a confirmation dialog. */
window.POIDH_CONFIG = {
  chainId: 8453,                       // Base
  chainIdHex: '0x2105',
  chainName: 'Base',
  // PoidhV3 core + claim NFT on Base (see README sources; verify on Basescan).
  coreContract: '0x5555Fa783936C260f77385b4E153B9725feF1719',
  nftContract: '0x27e117cc9a8da363442e7bd0618939e3eeeacf6a',
  // poidh.xyz frontend ids on Base = contract ids + this v2 offset.
  frontendIdOffset: 986,
  minBountyEth: '0.001',
  bountyUrl: 'https://poidh.xyz/base/bounty/1608',
  exampleDraftUrl: 'https://poidh.xyz/d/bafkreibk5inddzrd6obxrrc4jlih3icpdsoperai7w3a2upak72fhjkgkm',
  // Draft JSON is pinned to IPFS; read it from public gateways, first hit wins.
  ipfsGateways: [
    'https://gateway.pinata.cloud/ipfs/',
    'https://ipfs.io/ipfs/',
    'https://dweb.link/ipfs/'
  ],
  explorerTx: 'https://basescan.org/tx/',
  explorerAddress: 'https://basescan.org/address/'
};
