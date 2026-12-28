import {
  createWebWallet,
  createIndexedDbTaskStateStore,
  type WebWalletConfig,
  Wallet,
  WalletStorageManager,
  StorageClient,
  LocalWalletPermissionsManager,
  IndexedDbPermissionStore,
} from '@1sat/wallet-browser';
import { syncAddresses, syncMessages, createContext as createActionContext } from '@1sat/actions';
import { createAssetPermissionModules } from '@1sat/permission-module';
import { createColorModule } from '@bsv/color-permission-module';
import type { WalletInterface } from '@bsv/sdk';
import { ChromeStorageService } from './services/ChromeStorage.service';
import { chainOf, colorOverlayDefaultOf, endpointsOf, opnsOverlayOf } from './utils/constants';
import type { Account, StorageConfig } from './services/types/chromeStorage.types';
import { decrypt } from './utils/crypto';
import type { Keys } from './utils/keys';
import { initSyncContext, type SyncContext } from './initSyncContext';
import { refileLegacyBaskets } from './services/legacyBaskets';
import { reconcileStorage, requestUsbFullPass } from './services/storageReconcileBackground';
import { pushBackups, pushChangedRows, recordBackupPush } from './services/backupSync';
import { showOneSatPrompt } from './services/oneSatPrompt';
import { createColorOverlayProvider } from './services/colorOverlay';
import { createColorTokenAccessHandler } from './services/colorConsent';
import { createHandleInboxSync } from './services/handles';

/** How often the BRC-169 handle inboxes are collected (matches the 1-minute inactivity-lock alarm). */
const HANDLE_INBOX_SYNC_INTERVAL_MS = 60_000;
/** Active store → backups, while the wallet is open. Incremental after the first run. */
const BACKUP_SYNC_INTERVAL_MS = 5 * 60 * 1000;

// Admin originator for the extension (bypasses all permission checks). The bare
// extension ID, as ChromeCWI sends it: toolbox permission checks reject a URL
// scheme, and no web page host can take this form.
export const ADMIN_ORIGINATOR = chrome.runtime.id;

/**
 * Wrap a wallet so every method call pre-binds `originator` to the supplied
 * value. Used to route internal-wallet calls (background sync, etc.) through
 * the permissions manager as the admin originator — encryption/decryption
 * still applies, permission prompts are short-circuited via the
 * `isAdminOriginator` check inside the manager.
 */
export function withOriginator(wallet: WalletInterface, originator: string): WalletInterface {
  return new Proxy(wallet, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver);
      if (typeof value !== 'function') return value;
      return function (...args: unknown[]) {
        if (args.length < 2 || args[1] === undefined) {
          return (value as Function).call(target, args[0], originator);
        }
        return (value as Function).apply(target, args);
      };
    },
  }) as WalletInterface;
}

/**
 * Decrypt keys from chrome storage using the passKey from session storage.
 * Throws if account or passKey is missing (caller should ensure authentication first).
 */
const decryptKeys = async (chromeStorageService: ChromeStorageService): Promise<Keys> => {
  const { account } = chromeStorageService.getCurrentAccountObject();
  const passKey = await chromeStorageService.getPassKey();

  if (!account?.encryptedKeys) {
    throw new Error('No account found - wallet not initialized');
  }
  if (!passKey) {
    throw new Error('No passKey found - user not authenticated');
  }

  const decrypted = await decrypt(account.encryptedKeys, passKey);
  return JSON.parse(decrypted) as Keys;
};

/**
 * Account context containing wallet and necessary sync components.
 * All components share the same lifecycle (account-specific).
 */
export interface AccountContext {
  wallet: LocalWalletPermissionsManager;
  baseWallet: Wallet;
  syncContext: SyncContext;
  storage: WalletStorageManager;
  remoteStorage?: StorageClient;
  setActiveStorage: (target: 'local' | string) => Promise<void>;
  addRemote: (url: string) => Promise<void>;
  /** Call to stop sync and destroy wallet */
  close: () => Promise<void>;
}

/**
 * Resolve a per-account storage config into the flat fields the SDK factory
 * expects. Missing storageConfig → local-only (no remotes).
 */
const resolveStorageConfig = (
  storageConfig: StorageConfig | undefined,
): { activeRemote?: string; backups?: string[] } => {
  if (!storageConfig) {
    return {};
  }
  const { activeRemote, remotes = [] } = storageConfig;
  // `remotes[]` holds every configured remote including the active; filter
  // the active out before passing to the factory so it doesn't double-connect.
  const backups = activeRemote ? remotes.filter((url) => url !== activeRemote) : remotes;
  return { activeRemote, backups };
};

/**
 * Read the per-install storageIdentityKey from chrome storage, generating
 * and persisting a new random value on first use. Shared across all
 * accounts on this install — the identity is a property of the local
 * IndexedDB, not of any individual account. Distinct from other installs
 * of the same account on the same remote so `WalletStorageManager` can
 * correctly identify which local store is authoritative.
 */
const ensureStorageIdentityKey = async (chromeStorageService: ChromeStorageService): Promise<string> => {
  const existing = chromeStorageService.getCurrentAccountObject().storageIdentityKey;
  if (existing) return existing;
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  const key = `yours-${hex}`;
  await chromeStorageService.update({ storageIdentityKey: key });
  return key;
};

export interface InitWalletOptions {
  onTransactionBroadcasted?: (txid: string) => void;
  onTransactionProven?: (txid: string) => void;
  /**
   * Runs once the wallet and storage are ready but BEFORE the address and
   * message syncs start. Work that needs the toolbox's exclusive sync lock
   * (a pending backup import) must happen here: the address sync holds
   * reader/writer locks almost continuously and the sync lock waits for all
   * of them, so an import started after it never gets in.
   */
  beforeSync?: (ctx: { storage: WalletStorageManager }) => Promise<void>;
  /** Runs once the address sync has completed (not on its failure). Errors are logged, never thrown. */
  afterSync?: (ctx: { storage: WalletStorageManager }) => Promise<void>;
}

/**
 * Open storage for the *currently selected* account for master backup only.
 * No address sync, permissions UI, or accountContext side effects.
 * Caller must set selectedAccount before calling, and await close() when done.
 */
export const openAccountStorageForBackup = async (
  chromeStorageService: ChromeStorageService,
): Promise<{ storage: WalletStorageManager; close: () => Promise<void> }> => {
  await chromeStorageService.getAndSetStorage();
  const keys = await decryptKeys(chromeStorageService);
  if (!keys.identityWif) {
    throw new Error('No identity key found in decrypted keys');
  }

  const { account } = chromeStorageService.getCurrentAccountObject();
  const { activeRemote, backups } = resolveStorageConfig(account?.storageConfig);
  const storageIdentityKey = await ensureStorageIdentityKey(chromeStorageService);

  const chain = chainOf(chromeStorageService.getNetwork());
  const { storage, destroy, monitor } = await createWebWallet({
    privateKey: keys.identityWif,
    chain,
    servicesBaseUrl: endpointsOf(chain).services,
    feeModel: { model: 'sat/kb', value: chromeStorageService.getCustomFeeRate() },
    activeRemote,
    backups,
    storageIdentityKey,
    taskStateStore: createIndexedDbTaskStateStore(),
  });

  // Stop monitor work so BackupSync/runOnce does not contend with getSyncChunk.
  try {
    monitor.stopTasks();
  } catch {
    // ignore
  }

  return {
    storage,
    close: async () => {
      await destroy();
    },
  };
};

/**
 * Initialize the Wallet instance with all sync components.
 *
 * Uses remote storage as the sole storage backend — no local IndexedDB.
 * The server handles transaction lifecycle (broadcasting, proof checking).
 *
 * Throws if account or passKey is missing (caller should ensure authentication first).
 * Call this after user authentication (unlock).
 */
export const initWallet = async (
  chromeStorageService: ChromeStorageService,
  options?: InitWalletOptions,
): Promise<AccountContext> => {
  // Ensure storage is loaded
  await chromeStorageService.getAndSetStorage();

  // 1. BROWSER-SPECIFIC: Decrypt keys
  const keys = await decryptKeys(chromeStorageService);
  if (!keys.identityWif) {
    throw new Error('No identity key found in decrypted keys');
  }

  const chain = chainOf(chromeStorageService.getNetwork());

  // 2. Create wallet using browser factory. Storage topology comes from the
  // current account's persisted storageConfig. storageIdentityKey is
  // per-install and lazily materialized.
  const { account, selectedAccount } = chromeStorageService.getCurrentAccountObject();
  // Key every per-account storage write by the account's map key. The address
  // inside the encrypted blob is encoded for the chain the blob was written on,
  // which can differ from the account's network; keying by it would create a
  // phantom account entry.
  const accountKey = selectedAccount ?? account?.addresses.identityAddress ?? keys.identityAddress;
  const { activeRemote, backups } = resolveStorageConfig(account?.storageConfig);
  const storageIdentityKey = await ensureStorageIdentityKey(chromeStorageService);

  const walletConfig: WebWalletConfig = {
    privateKey: keys.identityWif,
    chain,
    servicesBaseUrl: endpointsOf(chain).services,
    feeModel: { model: 'sat/kb', value: chromeStorageService.getCustomFeeRate() },
    activeRemote,
    backups,
    storageIdentityKey,
    taskStateStore: createIndexedDbTaskStateStore(),
  };

  const t0 = Date.now();
  const mark = (step: string) => console.log(`[initWallet] +${Date.now() - t0}ms ${step}`);
  mark(`createWebWallet start (activeRemote=${activeRemote ?? 'local'}, backups=${backups?.length ?? 0})`);
  const {
    wallet: baseWallet,
    destroy: destroyWallet,
    storage,
    remoteStorage,
    setActiveStorage,
    addRemote,
  } = await createWebWallet(walletConfig);
  mark(
    `createWebWallet done; active=${storage.getActiveStoreName?.() ?? '?'} stores=${JSON.stringify(
      storage.getStores?.().map((s) => ({ name: s.storageName, active: s.isActive, enabled: s.isEnabled })) ?? [],
    )}`,
  );

  // 3. Build the IndexedDB-backed permission store used by
  //    LocalWalletPermissionsManager for basket/cert/spending grants.
  const permissionStore = new IndexedDbPermissionStore({ scope: 'yours-wallet' });

  // 4. Build per-asset permission modules (1sat / bsv21 / lock).
  //    Shared toolkit; separate BRC-99 scheme ids. Base wallet is used for
  //    internal apply crypto so createSignature does not re-prompt.
  const assetModules = createAssetPermissionModules({
    wallet: baseWallet,
    promptHandler: showOneSatPrompt,
    adminOriginator: ADMIN_ORIGINATOR,
    // Reuse the same permission store the LocalWalletPermissionsManager
    // uses, so basket grants persisted via the grouped-permission popup
    // are picked up by the module's basket-access checks (and vice versa).
    permissionStore,
  });

  // 4b. 1Color (BRC-207) module for BRC-162 tokens: `p color` protocols,
  //     baskets and labels. Overlay per token: the account's override from
  //     Settings > Token overlays, else the chain default. Consent goes
  //     through the same prompt window and permission store as the 1Sat modules.
  const colorAccountId = chromeStorageService.getCurrentAccountObject().selectedAccount ?? keys.identityAddress;
  const colorProvider = createColorOverlayProvider({
    defaultOrigin: colorOverlayDefaultOf(chain),
    getOverrides: () => chromeStorageService.getColorOverlayOverrides(colorAccountId),
  });
  const color = createColorModule({
    wallet: baseWallet,
    provider: colorProvider,
    requestTokenAccess: createColorTokenAccessHandler({
      promptHandler: showOneSatPrompt,
      permissionStore,
      adminOriginator: ADMIN_ORIGINATOR,
    }),
  });

  // 5. Wrap with permissions manager for external app access control.
  // Grants persist in IndexedDB (off-chain) via LocalWalletPermissionsManager.
  const wallet = new LocalWalletPermissionsManager(
    baseWallet,
    ADMIN_ORIGINATOR,
    { permissionModules: { ...assetModules, color } },
    { store: permissionStore },
  );

  // 5. Initialize sync context (derives addresses, creates services, queue, addressManager).
  // Background sync calls go through the manager-wrapped wallet (admin
  // originator pre-bound) so internalizeAction encrypts customInstructions
  // consistently with dApp-initiated writes. Without this wrap, sync would
  // bypass the manager entirely and produce plaintext customInstructions —
  // creating mixed-encoding rows that break later reads.
  const adminWallet = withOriginator(wallet, ADMIN_ORIGINATOR);

  mark('permissions + sync context ready');

  const maxKeyIndex = account?.settings?.maxKeyIndex ?? 4; // default: 0-4 = 5 addresses
  const syncContext = await initSyncContext({
    wallet: adminWallet,
    chain,
    maxKeyIndex,
  });

  // 5b. Persist the primary address so other accounts can display it in the UI.
  // Keep the user's receive-screen selection across lock/unlock and account
  // switches, but replace it when it is no longer one of this account's derived
  // addresses (wrong chain prefix, or a derivation protocol change) so the UI
  // never shows an address sync does not watch.
  const storedPrimary = account?.primaryAddress;
  if (!storedPrimary || !syncContext.addressManager.isOurAddress(storedPrimary)) {
    const primaryAddress = syncContext.addressManager.getPrimaryAddress();
    if (primaryAddress) {
      chromeStorageService.updateNested('accounts', {
        [accountKey]: { primaryAddress } as unknown as Account,
      });
    }
  }

  // 6. Run address sync via syncAddresses action (fire-and-forget)
  const actionCtx = createActionContext(adminWallet, { chain, services: syncContext.services });

  const sendSyncStatus = (data: { status: string; [key: string]: unknown }) => {
    chrome.runtime
      .sendMessage({
        action: 'syncStatusUpdate',
        data,
      })
      .catch(() => {
        // Ignore errors if popup is not open
      });
  };

  if (options?.beforeSync) {
    mark('beforeSync start');
    try {
      await options.beforeSync({ storage });
    } catch (err) {
      console.error('[initWallet] beforeSync failed:', err);
    }
    mark('beforeSync done');
  }

  // Wallet-data migrations. After beforeSync so a restored backup's data is in
  // storage before they look at it, and before the address sync, whose locks
  // would keep the reconcile's sync lock waiting.
  const stampDataVersion = (dataVersion: number) =>
    chromeStorageService.updateNested('accounts', {
      [accountKey]: { dataVersion } as unknown as Account,
    });
  // Steps run in order; each stamps its own version (see ACCOUNT_DATA_VERSION).
  let dataVersion = account?.dataVersion ?? 0;

  if (dataVersion < 1) {
    mark('legacy basket migration start');
    try {
      await refileLegacyBaskets(storage);
      await stampDataVersion(1);
      dataVersion = 1;
    } catch (err) {
      console.error('[initWallet] legacy basket migration failed; will retry next open', err);
    }
    mark('legacy basket migration done');
  }

  // Runs once whatever the outcome: a failed run leaves its record for
  // Settings > Troubleshooting, where the user can retry. Only a run the
  // worker never finished (no stamp) is tried again on the next open.
  if (dataVersion === 1) {
    const config = account?.storageConfig;
    const remoteUrl = config?.activeRemote || config?.remotes?.[0];
    if (remoteUrl) {
      mark('storage reconcile migration start');
      await reconcileStorage(storage, syncContext.services, remoteUrl, 'migration').catch((err) =>
        console.error('[initWallet] storage reconcile migration failed:', err),
      );
      await requestUsbFullPass(chromeStorageService, accountKey).catch((err) =>
        console.error('[initWallet] could not request a USB full pass:', err),
      );
      mark('storage reconcile migration done');
    }
    await stampDataVersion(2);
  }

  // The active store is the source of truth; every other registered store is
  // a backup brought up to date from it: once after the address sync on
  // open, then on a timer. Never throws; failures are logged and recorded.
  const pushBackupsAndRecord = async (announce = false) => {
    // On open the popup is waiting on this step; say so, since the first
    // catch-up on a wallet with a lot of history can take a while.
    if (announce && (storage._backups?.length ?? 0) > 0) {
      sendSyncStatus({
        status: 'backup',
        message: activeRemote ? 'Updating the backup on this device…' : 'Updating remote backups…',
      });
    }
    const t = Date.now();
    const results = await pushBackups(storage);
    if (results.length > 0) {
      const summary = results
        .map((r) => (r.error ? `${r.storageName}: FAILED ${r.error}` : `${r.storageName}: +${r.inserts} ~${r.updates}`))
        .join('; ');
      console.log(`[initWallet] backup push (${Date.now() - t}ms): ${summary}`);
    }
    await recordBackupPush(results);
    // With a remote active, the local store is a backup and the USB backup
    // copies it. Rows a push merges in keep their timestamps from the remote,
    // which the USB runner's incremental cursor has usually already passed;
    // ask it for a full pass, as the storage repair does.
    if (activeRemote && pushChangedRows(results)) {
      await requestUsbFullPass(chromeStorageService, accountKey).catch((err) =>
        console.error('[initWallet] could not request a USB full pass:', err),
      );
    }
  };
  const backupTimer = setInterval(() => void pushBackupsAndRecord(), BACKUP_SYNC_INTERVAL_MS);

  console.log('[initWallet] Starting address sync...');
  sendSyncStatus({ status: 'start', addressCount: maxKeyIndex + 1 });

  syncAddresses
    .execute(actionCtx, {
      count: maxKeyIndex + 1,
      onProgress: (progress) => {
        sendSyncStatus({ status: 'progress', ...progress });
      },
    })
    .then(async (result) => {
      console.log('[initWallet] Address sync complete:', result);
      if (options?.afterSync) {
        try {
          await options.afterSync({ storage });
        } catch (err) {
          console.error('[initWallet] afterSync failed:', err);
        }
      }
      // Backups catch up before `complete` goes out: the USB backup runs on
      // that message and reads the local store, which must hold this sync's
      // rows first when a remote is active.
      await pushBackupsAndRecord(true);
      sendSyncStatus({ status: 'complete', ...result });
    })
    .catch(async (error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      console.error('[initWallet] Address sync failed:', error);
      await pushBackupsAndRecord(true);
      sendSyncStatus({ status: 'error', message });
    });

  // Sync incoming paymail payments from the message box (fire-and-forget)
  syncMessages
    .execute(actionCtx, { messageboxUrl: endpointsOf(chain).messagebox })
    .then((result) => {
      if (result.processed > 0 || result.failed > 0) {
        console.log('[initWallet] Message box sync complete:', result);
      }
    })
    .catch((error: unknown) => {
      console.error('[initWallet] Message box sync failed:', error);
    });

  // Collect the transaction-delivery box at the messagebox of every BRC-169
  // handle the wallet holds: once now, then on a timer (fire-and-forget).
  // 1Color receipts go first to each token's overlay, resolved as for sends:
  // the Settings > Token overlays override, else the chain default. OpNS names
  // go first to the chain's name overlay.
  const syncHandleInboxes = createHandleInboxSync(actionCtx, {
    overlayFor: (assetId) => colorProvider.resolveOrigin(assetId),
    opnsOverlay: opnsOverlayOf(chain),
  });
  void syncHandleInboxes();
  const handleInboxTimer = setInterval(() => void syncHandleInboxes(), HANDLE_INBOX_SYNC_INTERVAL_MS);

  // Create close function
  const close = async () => {
    color.dispose();
    clearInterval(handleInboxTimer);
    clearInterval(backupTimer);
    await destroyWallet();
  };

  return {
    wallet,
    baseWallet,
    syncContext,
    storage,
    remoteStorage,
    setActiveStorage,
    addRemote,
    close,
  };
};
