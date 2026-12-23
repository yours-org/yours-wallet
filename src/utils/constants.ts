import { NetWork } from '../services/types/provider.types';
import { ONESAT_MAINNET_CONTENT_URL, ONESAT_MAINNET_URL } from '@1sat/actions';
import genericTokenIcon from '../assets/generic-token.svg';

export const MAINNET_ADDRESS_PREFIX = 0x00;
export const TESTNET_ADDRESS_PREFIX = 0x6f;

export type WalletChain = 'main' | 'test';

/** Block explorer transaction page for the given chain (bananablocks.com, or test.bananablocks.com on testnet). */
export const explorerTxUrl = (txid: string, chain: WalletChain = 'main'): string =>
  `https://${chain === 'test' ? 'test.' : ''}bananablocks.com/tx/${txid}`;

export const chainOf = (network?: NetWork): WalletChain => (network === NetWork.Testnet ? 'test' : 'main');

export const addressPrefixOf = (network?: NetWork): number =>
  network === NetWork.Testnet ? TESTNET_ADDRESS_PREFIX : MAINNET_ADDRESS_PREFIX;
export const BSV_DECIMAL_CONVERSION = 100000000;
export const FEE_PER_KB = 100;
export const INACTIVITY_LIMIT = 10 * 60 * 1000; // 10 minutes
export const SNACKBAR_TIMEOUT = 3 * 1000; // 2.5 seconds
export const HOSTED_YOURS_IMAGE = 'https://i.ibb.co/zGcthBv/yours-org-light.png';
export const YOURS_DEV_WALLET = '1MtzWXQEYGp89bQ9U2nfrnuChFv37j6pV6';
export const ONE_SAT_MARKET_URL = 'https://1sat.market/market';
export const MESSAGEBOX_URL = 'https://messagebox.1sat.app';
/** Bundled with the extension: a token with no icon of its own must not depend on a third-party host. */
export const GENERIC_TOKEN_ICON = genericTokenIcon;
export const KNOWN_BURN_ADDRESSES = ['1111111111111111111114oLvT2', '1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa'];

// DERIVATION PATHS
export const DEFAULT_WALLET_PATH = "m/44'/236'/0'/1/0";
export const DEFAULT_ORD_PATH = "m/44'/236'/1'/0/0";
export const DEFAULT_RELAYX_ORD_PATH = "m/44'/236'/0'/2/0";
export const SWEEP_PATH = "m/44'/236'/0'/0/0";
export const DEFAULT_IDENTITY_PATH = "m/0'/236'/0'/0/0";
export const DEFAULT_TWETCH_WALLET_PATH = 'm/0/0';
/**
 * Storage schema version. Bump when adding a migration in ChromeStorageService.runMigrations.
 *  5: deviceId / showWelcome
 *  6: per-account storageConfig
 *  7: stamped by v5.0.3–v5.1.0 after the unlock-time basket re-file; no storage change
 *  8: customFeeRate reset to FEE_PER_KB for every account (v5.0.4)
 */
export const CHROME_STORAGE_OBJECT_VERSION = 11;
/**
 * Per-account wallet-data version (`Account.dataVersion`). Wallet-data migrations
 * run in initWallet for the account being opened; bump when adding one.
 *  1: legacy 'p 1sat' baskets re-filed
 *  2: local and remote storage reconciled once (Repair Sync)
 */
export const ACCOUNT_DATA_VERSION = 2;

/** Default remote storage provider (active store for new wallets). */
export const DEFAULT_STORAGE_REMOTE_URL = 'https://wallet.1sat.app';

/** Yours support channel on Discord (Settings > Troubleshooting). */
export const DISCORD_SUPPORT_URL = 'https://discord.gg/RD4uuhzMSh';
/** Testnet faucet users can hit for free test coins. */
export const TESTNET_FAUCET_URL = 'https://faucet.bananablocks.com';

/** Account service (`/account/status`) for the default storage provider. */
export const DEFAULT_ACCOUNT_URL = 'https://accounts.1sat.app';

/** Testnet hosts. */
const TESTNET_SERVICES_URL = 'https://testnet.api.1sat.app';
const TESTNET_WALLET_URL = 'https://testnet.wallet.1sat.app';
const TESTNET_ACCOUNTS_URL = 'https://testnet.messagebox.1sat.app';

export type ChainEndpoints = { services: string; storage: string; account: string; messagebox: string };

/** Where a user registers a BRC-169 handle (Settings > Register a handle), per chain. */
export const HANDLE_REGISTRATION_URL = 'https://accounts.1sat.app';
export const TESTNET_HANDLE_REGISTRATION_URL = 'https://accounts.testnet.1sat.app/';

export const handleRegistrationUrlOf = (chain: WalletChain): string =>
  chain === 'test' ? TESTNET_HANDLE_REGISTRATION_URL : HANDLE_REGISTRATION_URL;

export const endpointsOf = (chain: WalletChain): ChainEndpoints =>
  chain === 'test'
    ? {
        services: TESTNET_SERVICES_URL,
        storage: TESTNET_WALLET_URL,
        account: TESTNET_ACCOUNTS_URL,
        messagebox: TESTNET_ACCOUNTS_URL,
      }
    : {
        services: ONESAT_MAINNET_URL,
        storage: DEFAULT_STORAGE_REMOTE_URL,
        account: DEFAULT_ACCOUNT_URL,
        messagebox: MESSAGEBOX_URL,
      };

/**
 * 1Color (BRC-207) token overlay, per chain: where the color module submits
 * token transactions and asks spendability/admission when no per-token
 * override is set (Settings > Token overlays). An origin serving BRC-22
 * `POST /submit` and BRC-24 `POST /lookup` at its root. No 1Color overlay runs
 * on mainnet yet: undefined there, so a token without an override fails closed.
 */
export const COLOR_OVERLAY_URL: string | undefined = undefined;
export const TESTNET_COLOR_OVERLAY_URL = 'https://testnet.openex.dev';

export const colorOverlayDefaultOf = (chain: WalletChain): string | undefined =>
  chain === 'test' ? TESTNET_COLOR_OVERLAY_URL : COLOR_OVERLAY_URL;

/**
 * OpNS name overlay, per chain: where received and swept names are checked and
 * submitted. None runs on testnet: undefined there, so name notices stay in the
 * mailbox and swept names are left where they are.
 */
export const OPNS_OVERLAY_URL = 'https://names.shruggr.cloud';

export const opnsOverlayOf = (chain: WalletChain): string | undefined =>
  chain === 'test' ? undefined : OPNS_OVERLAY_URL;

/**
 * Open Exchange, per chain: where the wallet quotes and runs 1Color swaps
 * (`@dcasegr/amm-client`). The same origin as the token overlay. Undefined
 * means no swap UI on that chain.
 */
export const swapExchangeOriginOf = (chain: WalletChain): string | undefined => colorOverlayDefaultOf(chain);

/**
 * The site where a user opens a liquidity pool for a token that has none, per
 * chain. Shown as a link from the coin detail page. Mainnet has no site yet:
 * undefined, and the page says so instead of linking.
 */
export const AMM_SITE_URL: string | undefined = undefined;
export const TESTNET_AMM_SITE_URL = 'https://1sat-amm.vercel.app/';
export const ammSiteUrlOf = (chain: WalletChain): string | undefined =>
  chain === 'test' ? TESTNET_AMM_SITE_URL : AMM_SITE_URL;

/**
 * The site's pools page with this token selected (`/pools?token=<txid>_<vout>`), so
 * "Open a pool" and "Provide liquidity" land on the token rather than the home page.
 */
export const ammPoolsUrlOf = (chain: WalletChain, assetId: string): string | undefined => {
  const site = ammSiteUrlOf(chain);
  if (!site) return undefined;
  const url = new URL('pools', site);
  url.searchParams.set('token', assetId);
  return url.toString();
};

/** Swap defaults: slippage the quote tolerates and the most pools one swap may split across. */
export const SWAP_DEFAULT_SLIPPAGE_PCT = 1;
export const SWAP_MAX_SOURCES = 5;

export const defaultStorageConfig = (chain: WalletChain) => {
  const { storage } = endpointsOf(chain);
  return { activeRemote: storage, remotes: [storage] };
};

export const LOCKUP_PREFIX = `97dfd76851bf465e8f715593b217714858bbe9570ff3bd5e33840a34e20ff026 02ba79df5f8ae7604a9830f03c7933028186aede0675a16f025dc4f8be8eec0382 1008ce7480da41702918d1ec8e6849ba32b4d65b1e40dc669c31a1e6306b266c 0 0`;

export const LOCKUP_SUFFIX = `OP_NOP 0 OP_PICK 0065cd1d OP_LESSTHAN OP_VERIFY 0 OP_PICK OP_4 OP_ROLL OP_DROP OP_3 OP_ROLL OP_3 OP_ROLL OP_3 OP_ROLL OP_1 OP_PICK OP_3 OP_ROLL OP_DROP OP_2 OP_ROLL OP_2 OP_ROLL OP_DROP OP_DROP OP_NOP OP_5 OP_PICK 41 OP_NOP OP_1 OP_PICK OP_7 OP_PICK OP_7 OP_PICK 0ac407f0e4bd44bfc207355a778b046225a7068fc59ee7eda43ad905aadbffc800 6c266b30e6a1319c66dc401e5bd6b432ba49688eecd118297041da8074ce0810 OP_9 OP_PICK OP_6 OP_PICK OP_NOP OP_6 OP_PICK OP_HASH256 0 OP_PICK OP_NOP 0 OP_PICK OP_1 OP_SPLIT OP_1 OP_SPLIT OP_1 OP_SPLIT OP_1 OP_SPLIT OP_1 OP_SPLIT OP_1 OP_SPLIT OP_1 OP_SPLIT OP_1 OP_SPLIT OP_1 OP_SPLIT OP_1 OP_SPLIT OP_1 OP_SPLIT OP_1 OP_SPLIT OP_1 OP_SPLIT OP_1 OP_SPLIT OP_1 OP_SPLIT OP_1 OP_SPLIT OP_1 OP_SPLIT OP_1 OP_SPLIT OP_1 OP_SPLIT OP_1 OP_SPLIT OP_1 OP_SPLIT OP_1 OP_SPLIT OP_1 OP_SPLIT OP_1 OP_SPLIT OP_1 OP_SPLIT OP_1 OP_SPLIT OP_1 OP_SPLIT OP_1 OP_SPLIT OP_1 OP_SPLIT OP_1 OP_SPLIT OP_1 OP_SPLIT OP_SWAP OP_CAT OP_SWAP OP_CAT OP_SWAP OP_CAT OP_SWAP OP_CAT OP_SWAP OP_CAT OP_SWAP OP_CAT OP_SWAP OP_CAT OP_SWAP OP_CAT OP_SWAP OP_CAT OP_SWAP OP_CAT OP_SWAP OP_CAT OP_SWAP OP_CAT OP_SWAP OP_CAT OP_SWAP OP_CAT OP_SWAP OP_CAT OP_SWAP OP_CAT OP_SWAP OP_CAT OP_SWAP OP_CAT OP_SWAP OP_CAT OP_SWAP OP_CAT OP_SWAP OP_CAT OP_SWAP OP_CAT OP_SWAP OP_CAT OP_SWAP OP_CAT OP_SWAP OP_CAT OP_SWAP OP_CAT OP_SWAP OP_CAT OP_SWAP OP_CAT OP_SWAP OP_CAT OP_SWAP OP_CAT OP_SWAP OP_CAT 00 OP_CAT OP_BIN2NUM OP_1 OP_ROLL OP_DROP OP_NOP OP_7 OP_PICK OP_6 OP_PICK OP_6 OP_PICK OP_6 OP_PICK OP_6 OP_PICK OP_NOP OP_3 OP_PICK OP_6 OP_PICK OP_4 OP_PICK OP_7 OP_PICK OP_MUL OP_ADD OP_MUL 414136d08c5ed2bf3ba048afe6dcaebafeffffffffffffffffffffffffffffff00 OP_1 OP_PICK OP_1 OP_PICK OP_NOP OP_1 OP_PICK OP_1 OP_PICK OP_MOD 0 OP_PICK 0 OP_LESSTHAN OP_IF 0 OP_PICK OP_2 OP_PICK OP_ADD OP_ELSE 0 OP_PICK OP_ENDIF OP_1 OP_ROLL OP_DROP OP_1 OP_ROLL OP_DROP OP_1 OP_ROLL OP_DROP OP_NOP OP_2 OP_ROLL OP_DROP OP_1 OP_ROLL OP_1 OP_PICK OP_1 OP_PICK OP_2 OP_DIV OP_GREATERTHAN OP_IF 0 OP_PICK OP_2 OP_PICK OP_SUB OP_2 OP_ROLL OP_DROP OP_1 OP_ROLL OP_ENDIF OP_3 OP_PICK OP_SIZE OP_NIP OP_2 OP_PICK OP_SIZE OP_NIP OP_3 OP_PICK 20 OP_NUM2BIN OP_1 OP_SPLIT OP_1 OP_SPLIT OP_1 OP_SPLIT OP_1 OP_SPLIT OP_1 OP_SPLIT OP_1 OP_SPLIT OP_1 OP_SPLIT OP_1 OP_SPLIT OP_1 OP_SPLIT OP_1 OP_SPLIT OP_1 OP_SPLIT OP_1 OP_SPLIT OP_1 OP_SPLIT OP_1 OP_SPLIT OP_1 OP_SPLIT OP_1 OP_SPLIT OP_1 OP_SPLIT OP_1 OP_SPLIT OP_1 OP_SPLIT OP_1 OP_SPLIT OP_1 OP_SPLIT OP_1 OP_SPLIT OP_1 OP_SPLIT OP_1 OP_SPLIT OP_1 OP_SPLIT OP_1 OP_SPLIT OP_1 OP_SPLIT OP_1 OP_SPLIT OP_1 OP_SPLIT OP_1 OP_SPLIT OP_1 OP_SPLIT OP_SWAP OP_CAT OP_SWAP OP_CAT OP_SWAP OP_CAT OP_SWAP OP_CAT OP_SWAP OP_CAT OP_SWAP OP_CAT OP_SWAP OP_CAT OP_SWAP OP_CAT OP_SWAP OP_CAT OP_SWAP OP_CAT OP_SWAP OP_CAT OP_SWAP OP_CAT OP_SWAP OP_CAT OP_SWAP OP_CAT OP_SWAP OP_CAT OP_SWAP OP_CAT OP_SWAP OP_CAT OP_SWAP OP_CAT OP_SWAP OP_CAT OP_SWAP OP_CAT OP_SWAP OP_CAT OP_SWAP OP_CAT OP_SWAP OP_CAT OP_SWAP OP_CAT OP_SWAP OP_CAT OP_SWAP OP_CAT OP_SWAP OP_CAT OP_SWAP OP_CAT OP_SWAP OP_CAT OP_SWAP OP_CAT OP_SWAP OP_CAT 20 OP_2 OP_PICK OP_SUB OP_SPLIT OP_NIP OP_4 OP_3 OP_PICK OP_ADD OP_2 OP_PICK OP_ADD 30 OP_1 OP_PICK OP_CAT OP_2 OP_CAT OP_4 OP_PICK OP_CAT OP_8 OP_PICK OP_CAT OP_2 OP_CAT OP_3 OP_PICK OP_CAT OP_2 OP_PICK OP_CAT OP_7 OP_PICK OP_CAT 0 OP_PICK OP_1 OP_ROLL OP_DROP OP_1 OP_ROLL OP_DROP OP_1 OP_ROLL OP_DROP OP_1 OP_ROLL OP_DROP OP_1 OP_ROLL OP_DROP OP_1 OP_ROLL OP_DROP OP_1 OP_ROLL OP_DROP OP_1 OP_ROLL OP_DROP OP_1 OP_ROLL OP_DROP OP_1 OP_ROLL OP_DROP OP_1 OP_ROLL OP_DROP OP_1 OP_ROLL OP_DROP OP_1 OP_ROLL OP_DROP OP_NOP 0 OP_PICK OP_7 OP_PICK OP_CHECKSIG OP_1 OP_ROLL OP_DROP OP_1 OP_ROLL OP_DROP OP_1 OP_ROLL OP_DROP OP_1 OP_ROLL OP_DROP OP_1 OP_ROLL OP_DROP OP_1 OP_ROLL OP_DROP OP_1 OP_ROLL OP_DROP OP_1 OP_ROLL OP_DROP OP_1 OP_ROLL OP_DROP OP_NOP OP_1 OP_ROLL OP_DROP OP_1 OP_ROLL OP_DROP OP_NOP OP_VERIFY OP_5 OP_PICK OP_NOP 0 OP_PICK OP_NOP 0 OP_PICK OP_SIZE OP_NIP OP_1 OP_PICK OP_1 OP_PICK OP_4 OP_SUB OP_SPLIT OP_DROP OP_1 OP_PICK OP_8 OP_SUB OP_SPLIT OP_NIP OP_1 OP_ROLL OP_DROP OP_1 OP_ROLL OP_DROP OP_NOP OP_NOP 0 OP_PICK 00 OP_CAT OP_BIN2NUM OP_1 OP_ROLL OP_DROP OP_NOP OP_1 OP_ROLL OP_DROP OP_NOP 0065cd1d OP_LESSTHAN OP_VERIFY OP_5 OP_PICK OP_NOP 0 OP_PICK OP_NOP 0 OP_PICK OP_SIZE OP_NIP OP_1 OP_PICK OP_1 OP_PICK 28 OP_SUB OP_SPLIT OP_DROP OP_1 OP_PICK 2c OP_SUB OP_SPLIT OP_NIP OP_1 OP_ROLL OP_DROP OP_1 OP_ROLL OP_DROP OP_NOP OP_NOP 0 OP_PICK 00 OP_CAT OP_BIN2NUM OP_1 OP_ROLL OP_DROP OP_NOP OP_1 OP_ROLL OP_DROP OP_NOP ffffffff00 OP_LESSTHAN OP_VERIFY OP_5 OP_PICK OP_NOP 0 OP_PICK OP_NOP 0 OP_PICK OP_SIZE OP_NIP OP_1 OP_PICK OP_1 OP_PICK OP_4 OP_SUB OP_SPLIT OP_DROP OP_1 OP_PICK OP_8 OP_SUB OP_SPLIT OP_NIP OP_1 OP_ROLL OP_DROP OP_1 OP_ROLL OP_DROP OP_NOP OP_NOP 0 OP_PICK 00 OP_CAT OP_BIN2NUM OP_1 OP_ROLL OP_DROP OP_NOP OP_1 OP_ROLL OP_DROP OP_NOP OP_2 OP_PICK OP_GREATERTHANOREQUAL OP_VERIFY OP_6 OP_PICK OP_HASH160 OP_1 OP_PICK OP_EQUAL OP_VERIFY OP_7 OP_PICK OP_7 OP_PICK OP_CHECKSIG OP_NIP OP_NIP OP_NIP OP_NIP OP_NIP OP_NIP OP_NIP OP_NIP`;

// Featured 3rd party integrations
export const featuredApps = [
  {
    icon: 'https://avatars.githubusercontent.com/u/159480043?s=400&u=8b1a3850d6e233f4d59af3275fe9e5e3fd81dcb3&v=4',
    name: 'Yours',
    link: 'https://yours.org',
  },
  {
    icon: 'https://pbs.twimg.com/profile_images/1469020626912354306/4WA3cIs3_400x400.jpg',
    name: 'Take It NFT',
    link: 'https://www.takeitnft.com/marketplace/global',
  },
  {
    icon: 'https://taleofshua.com/assets/shua_swd_512.png',
    name: 'Tale of Shua',
    link: 'https://taleofshua.com/profile/',
  },
  {
    icon: 'https://avatars.githubusercontent.com/u/52027588?v=4',
    name: 'sCrypt',
    link: 'https://docs.scrypt.io/tokens/tutorials/ordinal-lock/#use-panda-wallet',
  },
  {
    icon: 'https://pbs.twimg.com/profile_images/1555622553799892993/m0C6BWiv_400x400.jpg',
    name: 'Haste Arcade',
    link: 'https://hastearcade.com',
  },
];

export const DEFAULT_ACCOUNT = {
  network: NetWork.Mainnet,
  addresses: { bsvAddress: '', ordAddress: '', identityAddress: '' },
  pubKeys: { bsvPubKey: '', ordPubKey: '', identityPubKey: '' },
  settings: {
    socialProfile: { avatar: HOSTED_YOURS_IMAGE, displayName: 'Anonymous' },
    favoriteTokens: [],
    customFeeRate: FEE_PER_KB,
  },
  balance: { bsv: 0, satoshis: 0, usdInCents: 0 },
  encryptedKeys: '',
  derivationTags: [],
  icon: HOSTED_YOURS_IMAGE,
  name: 'Account 1',
  ordinals: [],
  paymentUtxos: [],
  storageConfig: {
    activeRemote: DEFAULT_STORAGE_REMOTE_URL,
    remotes: [DEFAULT_STORAGE_REMOTE_URL],
  },
};
