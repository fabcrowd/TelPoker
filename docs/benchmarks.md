# Adiri benchmarks

Generated 2026-12-25 from verified real runs of the Adiri live suites. Every number below carries its own date, sample size and conditions.

- These numbers were measured through the public RPC https://rpc.adiri.tel, not through our own observer node. Public RPC load and rate limits affect them.
- Contract measurements use the bench probe contract, not the production contracts.
- The harness sent at most 10 requests per second.
- Chain ID 2017. Client version reported by the RPC: 0.18.0 (55e0c10ad2147d3e7da40f58e092b47bebfc5485).
- Every transaction in the results files on this page (111, in 1 file) was re-read from the chain by adiri:verify; a results file with no transactions is recorded by its hash only; fork runs never reach this page.

## Source funded.json

Suite funded, run from 2026-12-22T02:29:48.002Z to 2026-12-22T02:32:09.053Z.

### funded

| Measurement | Value | Unit | Sample size | Method | Conditions | Date |
|---|---|---|---|---|---|---|
| Test wallet balance before the funded run | 500021449999346048835 | wei | 1 | eth_getBalance of the test address before any transaction | public RPC https://rpc.adiri.tel, not our own observer node, at most 10 requests per second, probe contract (AdiriProbe), not the production contracts; worst case at the fee ceiling 54463000000000005 wei | 2026-12-22T02:29:48.459Z |

### transfer

| Measurement | Value | Unit | Sample size | Method | Conditions | Date |
|---|---|---|---|---|---|---|
| Gas used by a plain TEL transfer | 21000 | gas | 1 | balances before and after; recipient gain must equal value, sender loss must equal value + gasUsed x effectiveGasPrice exactly | public RPC https://rpc.adiri.tel, not our own observer node, at most 10 requests per second, probe contract (AdiriProbe), not the production contracts | 2026-12-22T02:29:51.414Z |
| Fee paid by a plain TEL transfer (gasUsed x effectiveGasPrice) | 147000 | wei | 1 | balances before and after; recipient gain must equal value, sender loss must equal value + gasUsed x effectiveGasPrice exactly | effective gas price 7 wei; public RPC https://rpc.adiri.tel, not our own observer node, at most 10 requests per second, probe contract (AdiriProbe), not the production contracts | 2026-12-22T02:29:51.415Z |
| Time from send to receipt of a plain transfer | 2161 | ms | 1 | wall clock from just before eth_sendRawTransaction until the receipt poll returns; includes the 1 s receipt polling interval | public RPC https://rpc.adiri.tel, not our own observer node, at most 10 requests per second, probe contract (AdiriProbe), not the production contracts | 2026-12-22T02:29:51.415Z |

### deploy

| Measurement | Value | Unit | Sample size | Method | Conditions | Date |
|---|---|---|---|---|---|---|
| Gas used to deploy AdiriProbe | 1993653 | gas | 1 | receipt gasUsed of the creation transaction from the forge artifact | public RPC https://rpc.adiri.tel, not our own observer node, at most 10 requests per second, probe contract (AdiriProbe), not the production contracts | 2026-12-22T02:29:54.175Z |
| AdiriProbe runtime code size | 8976 | bytes | 1 | eth_getCode length at the deployed address | public RPC https://rpc.adiri.tel, not our own observer node, at most 10 requests per second, probe contract (AdiriProbe), not the production contracts | 2026-12-22T02:29:54.175Z |

### act

| Measurement | Value | Unit | Sample size | Method | Conditions | Date |
|---|---|---|---|---|---|---|
| Gas used by one act call (EIP-712 signature check, first act of a hand) | 46277 | gas | 1 | receipt gasUsed; the Action typed data was signed by an in-test session key, never the test key; Acted event, stack and committed checked on chain | public RPC https://rpc.adiri.tel, not our own observer node, at most 10 requests per second, probe contract (AdiriProbe), not the production contracts | 2026-12-22T02:30:02.632Z |
| Gas used by a repeated seq (returns false, no Acted event, nextSeq unchanged) | 35286 | gas | 1 | eth_call result false, then the same signed act sent as a transaction; status success, no Acted log, nextSeq and stack unchanged (PLAN section 3.2) | public RPC https://rpc.adiri.tel, not our own observer node, at most 10 requests per second, probe contract (AdiriProbe), not the production contracts | 2026-12-22T02:30:05.483Z |

### deal

| Measurement | Value | Unit | Sample size | Method | Conditions | Date |
|---|---|---|---|---|---|---|
| dealHolePerSeat gas, 6 seats (one storage slot per seat) | 188969 | gas | 1 | receipt gasUsed; commitments and board cards come from the TypeScript reference deck | public RPC https://rpc.adiri.tel, not our own observer node, at most 10 requests per second, probe contract (AdiriProbe), not the production contracts | 2026-12-22T02:30:18.617Z |
| dealHoleHashed gas, 6 seats (one slot, commitments in the event) | 58309 | gas | 1 | receipt gasUsed; commitments and board cards come from the TypeScript reference deck | public RPC https://rpc.adiri.tel, not our own observer node, at most 10 requests per second, probe contract (AdiriProbe), not the production contracts | 2026-12-22T02:30:18.617Z |
| dealStreet gas, flop (3 cards) | 31383 | gas | 1 | receipt gasUsed; commitments and board cards come from the TypeScript reference deck | public RPC https://rpc.adiri.tel, not our own observer node, at most 10 requests per second, probe contract (AdiriProbe), not the production contracts | 2026-12-22T02:30:18.617Z |
| dealStreet gas, turn (1 card) | 30717 | gas | 1 | receipt gasUsed; commitments and board cards come from the TypeScript reference deck | public RPC https://rpc.adiri.tel, not our own observer node, at most 10 requests per second, probe contract (AdiriProbe), not the production contracts | 2026-12-22T02:30:18.617Z |
| dealStreet gas, river (1 card) | 30717 | gas | 1 | receipt gasUsed; commitments and board cards come from the TypeScript reference deck | public RPC https://rpc.adiri.tel, not our own observer node, at most 10 requests per second, probe contract (AdiriProbe), not the production contracts | 2026-12-22T02:30:18.617Z |

### settle

| Measurement | Value | Unit | Sample size | Method | Conditions | Date |
|---|---|---|---|---|---|---|
| Settle-shaped call gas, 2 seats, probe evaluator, not the production HandEvaluator (counting evaluator) | 165982 | gas | 1 | settle(serverSeed): seed check, Fisher-Yates deck, 2-seat 7-card ranking by the counting evaluator, single pot, payout; winner mask 2 and rake 1 equal the brute-force TypeScript reference, chips conserved | 2 seats, 2 acts, public RPC https://rpc.adiri.tel, not our own observer node, at most 10 requests per second, probe contract (AdiriProbe), not the production contracts | 2026-12-22T02:30:28.377Z |
| Settle-shaped call gas, 6 seats, probe evaluator, not the production HandEvaluator (counting evaluator) | 267228 | gas | 1 | settle(serverSeed): seed check, Fisher-Yates deck, 6-seat 7-card ranking by the counting evaluator, single pot, payout; winner mask 6 and rake 3 equal the brute-force TypeScript reference, chips conserved; seat 0 folded while holding the best 7 cards and is not in the winner mask | 6 seats, 7 acts, public RPC https://rpc.adiri.tel, not our own observer node, at most 10 requests per second, probe contract (AdiriProbe), not the production contracts | 2026-12-22T02:30:45.044Z |
| Settle-shaped call gas, 9 seats, probe evaluator, not the production HandEvaluator (counting evaluator) | 352208 | gas | 1 | settle(serverSeed): seed check, Fisher-Yates deck, 9-seat 7-card ranking by the counting evaluator, single pot, payout; winner mask 256 and rake 4 equal the brute-force TypeScript reference, chips conserved | 9 seats, 10 acts, public RPC https://rpc.adiri.tel, not our own observer node, at most 10 requests per second, probe contract (AdiriProbe), not the production contracts | 2026-12-22T02:31:08.064Z |
| Settle-shaped call gas, 2 seats, rake at the cap, probe evaluator, not the production HandEvaluator (counting evaluator) | 146129 | gas | 1 | settle(serverSeed): seed check, Fisher-Yates deck, 2-seat 7-card ranking by the counting evaluator, single pot, payout; winner mask 1 and rake 30 equal the brute-force TypeScript reference, chips conserved; the pot 800 makes the rake hit the cap 30 | 2 seats, 2 acts, public RPC https://rpc.adiri.tel, not our own observer node, at most 10 requests per second, probe contract (AdiriProbe), not the production contracts | 2026-12-22T02:31:22.333Z |

### rank

| Measurement | Value | Unit | Sample size | Method | Conditions | Date |
|---|---|---|---|---|---|---|
| Ranking alone gas (rankHandsTx: deck derivation plus ranking), 2 seats, probe evaluator, not the production HandEvaluator (counting evaluator) | 93167 | gas | 1 | receipt gasUsed of rankHandsTx, 2 seats, scores equal the TypeScript reference | 2 seats, public RPC https://rpc.adiri.tel, not our own observer node, at most 10 requests per second, probe contract (AdiriProbe), not the production contracts | 2026-12-22T02:30:30.643Z |
| Ranking alone gas (rankHandsTx: deck derivation plus ranking), 6 seats, probe evaluator, not the production HandEvaluator (counting evaluator) | 156467 | gas | 1 | receipt gasUsed of rankHandsTx, 6 seats, scores equal the TypeScript reference | 6 seats, public RPC https://rpc.adiri.tel, not our own observer node, at most 10 requests per second, probe contract (AdiriProbe), not the production contracts | 2026-12-22T02:30:48.947Z |
| Ranking alone gas (rankHandsTx: deck derivation plus ranking), 9 seats, probe evaluator, not the production HandEvaluator (counting evaluator) | 201475 | gas | 1 | receipt gasUsed of rankHandsTx, 9 seats, scores equal the TypeScript reference | 9 seats, public RPC https://rpc.adiri.tel, not our own observer node, at most 10 requests per second, probe contract (AdiriProbe), not the production contracts | 2026-12-22T02:31:11.971Z |

### burst

| Measurement | Value | Unit | Sample size | Method | Conditions | Date |
|---|---|---|---|---|---|---|
| Burst wall time, first send to last receipt | 20868 | ms | 40 | 40 signed act calls sent from the one test key with explicit rising nonces, without waiting for receipts in between, in chunks of at most 15 pending transactions per sender (our own 10 requests per second limiter spaces the sends); then all receipts read; the game-order check covers all chunks together. Time to receipt includes the 1 s receipt polling interval. Assert (blockNumber, transactionIndex) rises strictly with the nonce and every act applied in seq order (PLAN section 3.3) | public RPC https://rpc.adiri.tel, not our own observer node, at most 10 requests per second, probe contract (AdiriProbe), not the production contracts | 2026-12-22T02:31:57.413Z |
| Blocks spanned by the burst | 9 | blocks | 40 | 40 signed act calls sent from the one test key with explicit rising nonces, without waiting for receipts in between, in chunks of at most 15 pending transactions per sender (our own 10 requests per second limiter spaces the sends); then all receipts read; the game-order check covers all chunks together. Time to receipt includes the 1 s receipt polling interval. Assert (blockNumber, transactionIndex) rises strictly with the nonce and every act applied in seq order (PLAN section 3.3) | public RPC https://rpc.adiri.tel, not our own observer node, at most 10 requests per second, probe contract (AdiriProbe), not the production contracts | 2026-12-22T02:31:57.413Z |
| Base fee per gas just before the burst | 7 | wei | 1 | eth_getBlockByNumber latest baseFeePerGas | public RPC https://rpc.adiri.tel, not our own observer node, at most 10 requests per second, probe contract (AdiriProbe), not the production contracts | 2026-12-22T02:31:57.413Z |
| Base fee per gas just after the burst | 7 | wei | 1 | eth_getBlockByNumber latest baseFeePerGas | public RPC https://rpc.adiri.tel, not our own observer node, at most 10 requests per second, probe contract (AdiriProbe), not the production contracts | 2026-12-22T02:31:57.413Z |

### nonce

| Measurement | Value | Unit | Sample size | Method | Conditions | Date |
|---|---|---|---|---|---|---|
| A transaction with nonce N+1 sent before nonce N | accepted | text | 1 | eth_sendRawTransaction with nonce N+1, outcome recorded (a refusal counts only when the error names the nonce as too high, a gap or not the next), then nonce N sent so nothing stays stuck; the gapped transaction is awaited for at most 120 s after nonce N is mined | the RPC accepted it and it was mined after nonce N; public RPC https://rpc.adiri.tel, not our own observer node, at most 10 requests per second, probe contract (AdiriProbe), not the production contracts | 2026-12-22T02:32:00.578Z |

### limit

| Measurement | Value | Unit | Sample size | Method | Conditions | Date |
|---|---|---|---|---|---|---|
| Deployment with 24577 bytes of runtime code (limit 24576) | rejected | text | 1 | tiny initcode that RETURNs 24577 zeroed bytes with gas limit 6000000 (the need is 4971949), after a control deployment of exactly 24576 bytes with the same limit; enforced only for a reverted receipt or an RPC error naming the code size | the transaction was included and reverted (the same gas limit deployed the 24,576-byte control); public RPC https://rpc.adiri.tel, not our own observer node, at most 10 requests per second, probe contract (AdiriProbe), not the production contracts | 2026-12-22T02:32:07.157Z |

### features

| Measurement | Value | Unit | Sample size | Method | Conditions | Date |
|---|---|---|---|---|---|---|
| EIP-7702 delegation by a type-4 transaction | unsupported | text | 1 | type-4 transaction from the test wallet with an authorization signed by a throwaway in-test key (not the test key) pointing at the deployed probe; eth_getCode of the throwaway address afterwards must be 0xef0100 plus the probe address. Unsupported counts only for an RPC error naming the transaction type or the authorization list | the RPC refused the type-4 transaction: TransactionExecutionError: Transaction creation failed.; public RPC https://rpc.adiri.tel, not our own observer node, at most 10 requests per second, probe contract (AdiriProbe), not the production contracts | 2026-12-22T02:32:07.761Z |

### cost

| Measurement | Value | Unit | Sample size | Method | Conditions | Date |
|---|---|---|---|---|---|---|
| derived: cost of one act call, gas x the mainnet base fee | 381117575099742327 | wei | 1 | measured gas 46277 multiplied by the mainnet base fee 8235572208651 wei at mainnet block 24513, read live and read-only with a plain public client | derived, not measured: Adiri's own base fee says nothing about cost. Gas from public RPC https://rpc.adiri.tel, not our own observer node, at most 10 requests per second, probe contract (AdiriProbe), not the production contracts | 2026-12-22T02:32:08.497Z |
| derived: cost of a settle-shaped call, 2 seats, gas x the mainnet base fee, probe evaluator, not the production HandEvaluator (counting evaluator) | 1366956746336310282 | wei | 1 | measured gas 165982 multiplied by the mainnet base fee 8235572208651 wei at mainnet block 24513, read live and read-only with a plain public client | derived, not measured: Adiri's own base fee says nothing about cost. Gas from public RPC https://rpc.adiri.tel, not our own observer node, at most 10 requests per second, probe contract (AdiriProbe), not the production contracts | 2026-12-22T02:32:08.497Z |
| derived: cost of a settle-shaped call, 6 seats, gas x the mainnet base fee, probe evaluator, not the production HandEvaluator (counting evaluator) | 2200775490173389428 | wei | 1 | measured gas 267228 multiplied by the mainnet base fee 8235572208651 wei at mainnet block 24513, read live and read-only with a plain public client | derived, not measured: Adiri's own base fee says nothing about cost. Gas from public RPC https://rpc.adiri.tel, not our own observer node, at most 10 requests per second, probe contract (AdiriProbe), not the production contracts | 2026-12-22T02:32:08.498Z |
| derived: cost of a settle-shaped call, 9 seats, gas x the mainnet base fee, probe evaluator, not the production HandEvaluator (counting evaluator) | 2900634416464551408 | wei | 1 | measured gas 352208 multiplied by the mainnet base fee 8235572208651 wei at mainnet block 24513, read live and read-only with a plain public client | derived, not measured: Adiri's own base fee says nothing about cost. Gas from public RPC https://rpc.adiri.tel, not our own observer node, at most 10 requests per second, probe contract (AdiriProbe), not the production contracts | 2026-12-22T02:32:08.498Z |

### Feature probes

| Feature | Outcome |
|---|---|
| eip7702.delegation | unsupported |
| limit.eip170Enforced | present |
| nonce.gapAccepted | present |

## Source newcomer.json

Suite newcomer, run from 2026-12-25T04:55:22.769Z to 2026-12-25T05:04:37.772Z.

### newcomer

| Measurement | Value | Unit | Sample size | Method | Conditions | Date |
|---|---|---|---|---|---|---|
| Passed check | 1. no wallet: the steps say none was found, Install MetaMask points to metamask.io/download, and at phone size Open this page in MetaMask shows | text | 1 | browser run | public RPC https://rpc.adiri.tel; a running site | 2026-12-25T05:04:37.772Z |
| Passed check | 2. wallet found, Adiri unknown: the button added chain 2017 with the preset's name, TEL (18 decimals), RPC and explorer; the step is done | text | 1 | browser run | public RPC https://rpc.adiri.tel; a running site | 2026-12-25T05:04:37.772Z |
| Passed check | 2b. sign-in path: a second wallet that did not know Adiri got it added by Log in, with the same values | text | 1 | browser run | public RPC https://rpc.adiri.tel; a running site | 2026-12-25T05:04:37.772Z |
| Passed check | 3. signed in through the page; the sign-in step is done | text | 1 | browser run | public RPC https://rpc.adiri.tel; a running site | 2026-12-25T05:04:37.772Z |
| Passed check | 4. no claim made: the newcomer was funded from the test wallet with 1000000000000000000 wei (10,000,000 chips) and the step is done; pass --claim to make the site's claim | text | 1 | browser run | public RPC https://rpc.adiri.tel; a running site | 2026-12-25T05:04:37.772Z |
| Passed check | 5. the lobby lists 8 tables with blinds and buy-ins in chips and their seats; bot labels on tables 1, 2, 3, 4 only | text | 1 | browser run | public RPC https://rpc.adiri.tel; a running site | 2026-12-25T05:04:37.772Z |
| Passed check | 6. table 5 (no bots): deposited 16,000 chips, sat with 2,000, no bot and no hand for 20 s, left and the stack is back in the lobby balance | text | 1 | browser run | public RPC https://rpc.adiri.tel; a running site | 2026-12-25T05:04:37.772Z |
| Passed check |    votes at table 1: the blinds doubled on chain, a bot came by the Votes tab and another into seat 2, the bot at seat 1 left after a right-click and stayed away until a vote added a bot again, and hand 1798174863176 settled | text | 1 | browser run | public RPC https://rpc.adiri.tel; a running site | 2026-12-25T05:04:37.772Z |
| Passed check |    table 1 heads-up after votes to remove:hands 1798174987329 settled with the newcomer acting against one bot | text | 1 | browser run | public RPC https://rpc.adiri.tel; a running site | 2026-12-25T05:04:37.772Z |
| Passed check | 7. table 1: 2 bot(s) sat with the BOT tag, the newcomer's seat had none, hands 1798174580216, 1798174652398, 1798174720596 settled with the newcomer acting, it left, and the bots left 34 s later | text | 1 | browser run | public RPC https://rpc.adiri.tel; a running site | 2026-12-25T05:04:37.772Z |
| Passed check | 9. cash out: withdrew 1269500000000000 wei; PlayerVault holds 0 for the newcomer; wallet 999669499999228208 wei = funding 1000000000000000000 - gas 771792 + hands -330500000000000 (2 wallet transactions) | text | 1 | browser run | public RPC https://rpc.adiri.tel; a running site | 2026-12-25T05:04:37.772Z |
| Passed check | 10. layout: lobby with the steps at 1440x900 and 390x844, table with chip figures and bot tags at 1440x900, 1280x1100 and 390x844 (touch): 0 problems | text | 1 | browser run | public RPC https://rpc.adiri.tel; a running site | 2026-12-25T05:04:37.772Z |
| Layout problems | 0 | text | 5 | [] | public RPC https://rpc.adiri.tel; a running site | 2026-12-25T05:04:37.772Z |
| Checks not made | 1 | text | 1 | ["step 4: the claim (not made: a hosted walk does not spend the site's claims; pass --claim to make it)"] | public RPC https://rpc.adiri.tel; a running site | 2026-12-25T05:04:37.772Z |
| Transactions of the run | 0 | text | 1 | every transaction found on the chain | public RPC https://rpc.adiri.tel; a running site | 2026-12-25T05:04:37.772Z |

## Source read.json

Suite read, run from 2026-12-21T03:19:11.974Z to 2026-12-21T03:21:31.072Z.

### chain

| Measurement | Value | Unit | Sample size | Method | Conditions | Date |
|---|---|---|---|---|---|---|
| Chain ID and client version | 2017; 0.18.0 (55e0c10ad2147d3e7da40f58e092b47bebfc5485) | text | 1 | eth_chainId and web3_clientVersion | public RPC https://rpc.adiri.tel, not our own observer node, at most 10 requests per second | 2026-12-21T03:19:24.366Z |
| Explorer root and block page HTTP status | 200; 200 | HTTP status | 2 | GET https://adiri.telscan.io and GET https://adiri.telscan.io/block/<latest - 100> | block 555302; public RPC https://rpc.adiri.tel, not our own observer node, at most 10 requests per second | 2026-12-21T03:19:24.648Z |
| Blocks produced between two reads | 1 | blocks | 2 | eth_blockNumber polled for up to 120 seconds; on no change the sampled history must have rising timestamps (2626 seconds across 120 blocks) | 92.6 seconds apart; public RPC https://rpc.adiri.tel, not our own observer node, at most 10 requests per second | 2026-12-21T03:20:57.251Z |

### fee

| Measurement | Value | Unit | Sample size | Method | Conditions | Date |
|---|---|---|---|---|---|---|
| Base fee per gas, minimum over the sample | 7 | wei | 120 | eth_getBlockByNumber baseFeePerGas on each block | latest 120 blocks up to 555402; public RPC https://rpc.adiri.tel, not our own observer node, at most 10 requests per second | 2026-12-21T03:20:57.251Z |
| Base fee per gas, maximum over the sample (changed: no) | 7 | wei | 120 | eth_getBlockByNumber baseFeePerGas on each block | latest 120 blocks up to 555402; public RPC https://rpc.adiri.tel, not our own observer node, at most 10 requests per second | 2026-12-21T03:20:57.251Z |

### blocks

| Measurement | Value | Unit | Sample size | Method | Conditions | Date |
|---|---|---|---|---|---|---|
| Mean seconds per block | 22.0672 | seconds | 119 | (last timestamp - first timestamp) / number of intervals | 119 intervals covering 2626 seconds, blocks 555283 to 555402; timestamps have one-second resolution; public RPC https://rpc.adiri.tel, not our own observer node, at most 10 requests per second | 2026-12-21T03:20:57.252Z |
| Per-block timestamp differences: min, median, p95, max, standard deviation | 1; 11; 81; 367; 37.863 | seconds (integers) | 119 | difference of consecutive block timestamps, summarised | 119 intervals covering 2626 seconds, blocks 555283 to 555402; timestamps have one-second resolution; public RPC https://rpc.adiri.tel, not our own observer node, at most 10 requests per second | 2026-12-21T03:20:57.252Z |
| Gas limit per block (minimum; maximum equal if the same) | 30000000; 30000000 | gas | 120 | eth_getBlockByNumber gasLimit | latest 120 blocks up to 555402; public RPC https://rpc.adiri.tel, not our own observer node, at most 10 requests per second | 2026-12-21T03:20:57.252Z |
| Mean gas used divided by gas limit | 0.006202 | ratio | 120 | mean of gasUsed / gasLimit per block | latest 120 blocks up to 555402; public RPC https://rpc.adiri.tel, not our own observer node, at most 10 requests per second | 2026-12-21T03:20:57.252Z |

### finality

| Measurement | Value | Unit | Sample size | Method | Conditions | Date |
|---|---|---|---|---|---|---|
| Lag of the safe block behind latest | 0 | blocks | 1 | eth_getBlockByNumber safe against latest read at the same moment | safe block 555403, latest 555403; public RPC https://rpc.adiri.tel, not our own observer node, at most 10 requests per second | 2026-12-21T03:20:57.458Z |
| Lag of the finalized block behind latest | 0 | blocks | 1 | eth_getBlockByNumber finalized against latest read at the same moment | finalized block 555403, latest 555403; public RPC https://rpc.adiri.tel, not our own observer node, at most 10 requests per second | 2026-12-21T03:20:57.617Z |
| Block hashes unchanged after re-reading | unchanged | text | 20 | hashes of the newest sampled blocks read again after the delay | 30 seconds later; blocks 555383 to 555402; public RPC https://rpc.adiri.tel, not our own observer node, at most 10 requests per second | 2026-12-21T03:21:29.563Z |

### features

| Measurement | Value | Unit | Sample size | Method | Conditions | Date |
|---|---|---|---|---|---|---|
| Opcode probes (PUSH0, MCOPY, TSTORE/TLOAD) returned the expected value | present | text | 3 | eth_call with creation code and no to; the result must equal 42 | public RPC https://rpc.adiri.tel, not our own observer node, at most 10 requests per second | 2026-12-21T03:21:29.865Z |
| Precompile probes (ecrecover, sha256, modexp, BN254 add, mul, pairing, blake2f, P256VERIFY) | ecrecover=present, sha256=present, modexp=present, bn254Add=present, bn254Mul=present, bn254Pairing=present, blake2f=present, p256verify=absent | text | 8 | eth_call to the precompile address; present only if the output equals a known answer | public RPC https://rpc.adiri.tel, not our own observer node, at most 10 requests per second | 2026-12-21T03:21:30.663Z |
| Contract code at the canonical addresses | create2Deployer=present, multicall3=present, entryPointV06=absent, entryPointV07=present | text | 4 | eth_getCode at the canonical address | public RPC https://rpc.adiri.tel, not our own observer node, at most 10 requests per second | 2026-12-21T03:21:31.071Z |

### Feature probes

| Feature | Outcome |
|---|---|
| code.create2Deployer | present |
| code.entryPointV06 | absent |
| code.entryPointV07 | present |
| code.multicall3 | present |
| opcode.MCOPY | present |
| opcode.PUSH0 | present |
| opcode.TSTORE_TLOAD | present |
| precompile.blake2f | present |
| precompile.bn254Add | present |
| precompile.bn254Mul | present |
| precompile.bn254Pairing | present |
| precompile.ecrecover | present |
| precompile.modexp | present |
| precompile.p256verify | absent |
| precompile.sha256 | present |
| tag.finalized | present |
| tag.safe | present |

