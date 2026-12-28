import { describe, expect, test } from 'bun:test';
import { PrivateKey, ProtoWallet, PublicKey, type WalletInterface, type WalletProtocol } from '@bsv/sdk';
import { deriveDepositAddresses, SYNC_PROTOCOLS } from '@1sat/actions';
import { ONESAT_PROTOCOL, ONESAT_V0_PROTOCOL } from '@1sat/types';
import { initSyncContext } from './initSyncContext';

const wallet = () => new ProtoWallet(PrivateKey.fromRandom()) as unknown as WalletInterface;

const addressAt = async (w: WalletInterface, protocolID: WalletProtocol, index: number) => {
  const { publicKey } = await w.getPublicKey({ protocolID, keyID: `1sat ${index}`, forSelf: true });
  return { address: PublicKey.fromString(publicKey).toAddress('test'), publicKey };
};

describe('initSyncContext', () => {
  test('keeps every sync derivation in the address map with the current default first', async () => {
    const w = wallet();
    const context = await initSyncContext({ wallet: w, chain: 'test', maxKeyIndex: 1 });

    expect(context.addressManager.getAddresses()).toHaveLength(SYNC_PROTOCOLS.length * 2);
    for (const protocolID of SYNC_PROTOCOLS) {
      for (let index = 0; index <= 1; index++) {
        const expected = await addressAt(w, protocolID, index);
        expect(context.addressManager.isOurAddress(expected.address)).toBe(true);
        expect(context.addressManager.getDerivation(expected.address)?.publicKey).toBe(expected.publicKey);
      }
    }

    const primary = await addressAt(w, ONESAT_PROTOCOL, 0);
    const second = await addressAt(w, ONESAT_PROTOCOL, 1);
    expect(context.addressManager.getPrimaryAddress()).toBe(primary.address);
    expect(context.addressManager.getAddressAtIndex(0)?.address).toBe(primary.address);
    expect(context.addressManager.getAddressAtIndex(1)?.address).toBe(second.address);
  });

  test('new address generation uses level 1, not either previous derivation', async () => {
    const w = wallet();
    const context = await initSyncContext({ wallet: w, chain: 'test', maxKeyIndex: 0 });
    const { derivations } = await deriveDepositAddresses.execute(
      { wallet: w, services: context.services, chain: 'test', isBaseWallet: true },
      { startIndex: 1, count: 1 },
    );

    const current = await addressAt(w, ONESAT_PROTOCOL, 1);
    const previous = await addressAt(w, ONESAT_V0_PROTOCOL, 1);
    expect(derivations).toHaveLength(1);
    expect(derivations[0].address).toBe(current.address);
    expect(derivations[0].address).not.toBe(previous.address);

    context.addressManager.addAddress(derivations[0]);
    expect(context.addressManager.getAddressAtIndex(1)?.address).toBe(current.address);
  });
});
