import { MasterCertificate, type WalletInterface } from '@bsv/sdk';
import { HANDLE_CERT_TYPE } from '@1sat/types';
import { resolveHandle, type HandleResolution } from '@1sat/client';
import { syncTransactionInbox, type OneSatContext } from '@1sat/actions';
import type { ChromeStorageService } from './ChromeStorage.service';
import type { ChromeStorageObject } from './types/chromeStorage.types';

/** A BRC-169 handle certificate held in the wallet, with its fields decrypted. */
export type HeldHandle = {
  handle: string;
  domain: string;
  certifier: string;
  serialNumber: string;
};

/** `@handle@domain`, the form the default "from" handle setting stores. */
export const formatHandle = (h: Pick<HeldHandle, 'handle' | 'domain'>): string => `@${h.handle}@${h.domain}`;

/**
 * List the BRC-169 handle certificates held in the wallet and decrypt their
 * `handle` and `domain` fields (BRC-52). `listCertificates` returns the
 * master keyring the certifier encrypted for this wallet, so the wallet
 * decrypts it with the certifier as counterparty. A certificate whose fields
 * cannot be decrypted is logged and left out.
 */
export const listHandles = async (wallet: WalletInterface): Promise<HeldHandle[]> => {
  const { certificates } = await wallet.listCertificates({ types: [HANDLE_CERT_TYPE], certifiers: [] });
  const handles: HeldHandle[] = [];
  for (const cert of certificates) {
    try {
      const fields = await MasterCertificate.decryptFields(wallet, cert.keyring ?? {}, cert.fields, cert.certifier);
      handles.push({
        handle: fields.handle,
        domain: fields.domain,
        certifier: cert.certifier,
        serialNumber: cert.serialNumber,
      });
    } catch (error) {
      console.error('[handles] could not decrypt handle certificate', cert.serialNumber, error);
    }
  }
  return handles;
};

/**
 * The default "from" handle the wallet should settle on, or null to leave the
 * setting alone. A wallet holding exactly one handle has nothing to choose:
 * that handle is the default, whether none was set or the set one is gone.
 * With none or several, the setting is the user's.
 */
export const autoDefaultHandle = (current: string | null | undefined, handles: HeldHandle[]): string | null => {
  if (handles.length !== 1) return null;
  const only = formatHandle(handles[0]);
  return current === only ? null : only;
};

/** Persist the account's default "from" handle (`''` clears it). */
export const saveDefaultHandle = async (chromeStorageService: ChromeStorageService, handle: string): Promise<void> => {
  const { account, selectedAccount } = chromeStorageService.getCurrentAccountObject();
  if (!account || !selectedAccount) return;
  const key: keyof ChromeStorageObject = 'accounts';
  const update: Partial<ChromeStorageObject['accounts']> = {
    [selectedAccount]: { ...account, settings: { ...account.settings, defaultHandle: handle } },
  };
  await chromeStorageService.updateNested(key, update);
};

type CachedResolution = { resolution: HandleResolution; expiresAt: number };

export type HandleInboxSyncOptions = {
  /**
   * The 1Color overlay (BRC-22 base URL) for one token, which its receipts
   * are submitted to before they are internalized; passed through to
   * `syncTransactionInbox`, which calls it per asset received. The wallet
   * passes the color overlay provider's `resolveOrigin` (the per-token
   * override from Settings > Token overlays, else the chain default).
   */
  overlayFor?: (assetId: string) => Promise<string | undefined>;
  /**
   * The OpNS name overlay received names are checked with and submitted to;
   * passed through to `syncTransactionInbox`. Without it, name notices stay in
   * the mailbox.
   */
  opnsOverlay?: string;
  /** For tests: stand-ins for the certificate listing, BRC-169 resolution and the inbox action. */
  listHandles?: (wallet: OneSatContext['wallet']) => Promise<HeldHandle[]>;
  resolveHandle?: (handle: string) => Promise<HandleResolution>;
  syncInbox?: (
    ctx: OneSatContext,
    input: {
      messageboxUrl: string;
      overlayFor?: (assetId: string) => Promise<string | undefined>;
      opnsOverlay?: string;
    },
  ) => ReturnType<typeof syncTransactionInbox.execute>;
};

/**
 * Collects the wallet's `transaction-delivery` box (BRC-232 deliveries and
 * BRC-169 payments, @1sat/actions `syncTransactionInbox`) at the messagebox
 * of every handle it holds, once per distinct messagebox. Each handle's own
 * resolution is cached in memory for its `ttl` seconds (BRC-169 §5.4; ttl 0
 * is never cached).
 */
export const createHandleInboxSync = (ctx: OneSatContext, opts: HandleInboxSyncOptions = {}) => {
  const list = opts.listHandles ?? listHandles;
  const resolve = opts.resolveHandle ?? resolveHandle;
  const sync = opts.syncInbox ?? ((c, input) => syncTransactionInbox.execute(c, input));
  const cache = new Map<string, CachedResolution>();
  let running = false;

  const resolveOwn = async (handle: string): Promise<HandleResolution> => {
    const cached = cache.get(handle);
    if (cached && Date.now() < cached.expiresAt) return cached.resolution;
    cache.delete(handle);
    const resolution = await resolve(handle);
    if (resolution.ttl > 0) {
      cache.set(handle, { resolution, expiresAt: Date.now() + resolution.ttl * 1000 });
    }
    return resolution;
  };

  return async (): Promise<void> => {
    if (running) return;
    running = true;
    try {
      const handles = new Set((await list(ctx.wallet)).map(formatHandle));

      const messageboxes = new Set<string>();
      for (const handle of handles) {
        try {
          const resolution = await resolveOwn(handle);
          messageboxes.add(resolution.messagebox);
        } catch (error) {
          console.error(`[handles] resolving own handle ${handle} failed:`, error);
        }
      }

      for (const messageboxUrl of messageboxes) {
        try {
          const result = await sync(ctx, {
            messageboxUrl,
            ...(opts.overlayFor ? { overlayFor: opts.overlayFor } : {}),
            ...(opts.opnsOverlay ? { opnsOverlay: opts.opnsOverlay } : {}),
          });
          if (result.error) {
            console.error(`[handles] transaction inbox sync at ${messageboxUrl} failed:`, result.error);
          } else if (result.received.length > 0 || result.skipped.length > 0) {
            console.log(`[handles] transaction inbox sync at ${messageboxUrl}:`, result);
          }
        } catch (error) {
          console.error(`[handles] transaction inbox sync at ${messageboxUrl} failed:`, error);
        }
      }
    } catch (error) {
      console.error('[handles] listing handle certificates failed:', error);
    } finally {
      running = false;
    }
  };
};
