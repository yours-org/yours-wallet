import { LEGACY_ONESAT_PROTOCOL, ONESAT_PROTOCOL, spendsFromLabels } from '@1sat/actions';
import type { PromptHandler } from '@1sat/permission-module';
import { LocalWalletPermissionsManager } from '@1sat/wallet-browser';
import type { CreateActionArgs, CreateSignatureArgs } from '@bsv/sdk';

type ManagerArgs = ConstructorParameters<typeof LocalWalletPermissionsManager>;

/** True when a page names itself by its own host. The admin originator belongs to the wallet. */
export const isPageOriginator = (originator: string, origin: string, admin: string): boolean => {
  const { host, hostname } = new URL(origin);
  return originator === host && hostname !== admin;
};

/** Names of the protocols whose keys hold items. */
const ITEM_KEY_PROTOCOLS: readonly string[] = [ONESAT_PROTOCOL[1], LEGACY_ONESAT_PROTOCOL[1]];

/** True for a protocol whose keys hold items, its name read as the key deriver reads it. */
export const isItemKeyProtocol = (protocolID: CreateSignatureArgs['protocolID']): boolean =>
  ITEM_KEY_PROTOCOLS.includes(protocolID[1].toLowerCase().trim());

/** True when each held item the labels name is named once, by its bare ID. */
export const namesEachItemOnce = (labels?: string[]): boolean => {
  const ids = spendsFromLabels(labels).flatMap((spend) => spend.id ?? []);
  return new Set(ids).size === ids.length && !ids.some((id) => id.startsWith('id:'));
};

/**
 * The permissions manager with this wallet's rules for app requests. The
 * wallet's own requests (the admin originator) go to the manager as they are.
 *
 *  - `createAction` hands on the BRC-100 fields, and names each held item once,
 *    by its bare ID.
 *  - `createSignature` with an item key is asked about every time, whatever
 *    the security level, and signs the request that was asked about.
 */
export class AppPermissionsManager extends LocalWalletPermissionsManager {
  constructor(
    private readonly baseWallet: ManagerArgs[0],
    private readonly admin: ManagerArgs[1],
    config: ManagerArgs[2],
    options: ManagerArgs[3],
    private readonly promptHandler: PromptHandler,
  ) {
    super(baseWallet, admin, config, options);
  }

  async createAction(args: CreateActionArgs, originator?: string) {
    if (originator === this.admin) return super.createAction(args, originator);
    const { description, inputBEEF, inputs, outputs, lockTime, version, labels, options } = args;
    if (!namesEachItemOnce(labels)) throw new Error('Each item must be named once, by its ID.');
    return super.createAction(
      { description, inputBEEF, inputs, outputs, lockTime, version, labels, options },
      originator,
    );
  }

  async createSignature(args: CreateSignatureArgs, originator?: string) {
    if (originator === this.admin || !isItemKeyProtocol(args.protocolID)) {
      return super.createSignature(args, originator);
    }
    const approved = await this.promptHandler({
      kind: 'signature',
      originator: originator ?? '',
      payload: {
        protocolID: args.protocolID,
        keyID: args.keyID,
        counterparty: args.counterparty,
        dataLength: (args.data ?? args.hashToDirectlySign)?.length ?? 0,
      },
      summary: 'Can send items or coins',
    });
    if (!approved) throw new Error('The signature was not approved.');
    return this.baseWallet.createSignature(args);
  }
}
