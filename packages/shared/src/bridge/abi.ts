const sendParamComponents = [
  { name: "dstEid", type: "uint32" },
  { name: "to", type: "bytes32" },
  { name: "amountLD", type: "uint256" },
  { name: "minAmountLD", type: "uint256" },
  { name: "extraOptions", type: "bytes" },
  { name: "composeMsg", type: "bytes" },
  { name: "oftCmd", type: "bytes" },
] as const;

const messagingFeeComponents = [
  { name: "nativeFee", type: "uint256" },
  { name: "lzTokenFee", type: "uint256" },
] as const;

export const erc20Abi = [
  {
    type: "function",
    name: "balanceOf",
    stateMutability: "view",
    inputs: [{ name: "account", type: "address" }],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "allowance",
    stateMutability: "view",
    inputs: [
      { name: "owner", type: "address" },
      { name: "spender", type: "address" },
    ],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "approve",
    stateMutability: "nonpayable",
    inputs: [
      { name: "spender", type: "address" },
      { name: "amount", type: "uint256" },
    ],
    outputs: [{ name: "", type: "bool" }],
  },
] as const;

export const tokenMigrationAbi = [
  { type: "function", name: "migrate", stateMutability: "nonpayable", inputs: [], outputs: [] },
  { type: "function", name: "migrationClosed", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "bool" }] },
  { type: "function", name: "migrationExpiry", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "uint256" }] },
  { type: "function", name: "paused", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "bool" }] },
] as const;

export const telcoinBridgeAbi = [
  {
    type: "function",
    name: "quoteSend",
    stateMutability: "view",
    inputs: [
      { name: "_sendParam", type: "tuple", components: sendParamComponents },
      { name: "_payInLzToken", type: "bool" },
    ],
    outputs: [{ name: "msgFee", type: "tuple", components: messagingFeeComponents }],
  },
  {
    type: "function",
    name: "send",
    stateMutability: "payable",
    inputs: [
      { name: "_sendParam", type: "tuple", components: sendParamComponents },
      { name: "_fee", type: "tuple", components: messagingFeeComponents },
      { name: "_refundAddress", type: "address" },
    ],
    outputs: [
      {
        name: "msgReceipt",
        type: "tuple",
        components: [
          { name: "guid", type: "bytes32" },
          { name: "nonce", type: "uint64" },
          { name: "fee", type: "tuple", components: messagingFeeComponents },
        ],
      },
      {
        name: "oftReceipt",
        type: "tuple",
        components: [
          { name: "amountSentLD", type: "uint256" },
          { name: "amountReceivedLD", type: "uint256" },
        ],
      },
    ],
  },
] as const;
