import { describe, expect, test } from 'bun:test';
import type { PromptRequest } from '@1sat/permission-module';
import { InMemoryPermissionStore } from '@1sat/wallet';
import type { CreateActionArgs, CreateSignatureArgs, WalletInterface, WalletProtocol } from '@bsv/sdk';
import { AppPermissionsManager, isItemKeyProtocol, isPageOriginator, namesEachItemOnce } from './appPermissions';

const ADMIN = 'admin-originator';
const APP = 'app.example';

/** A manager over a base wallet that records the requests it is handed. */
const setup = (answer: boolean | Error) => {
  const asked: PromptRequest[] = [];
  const signed: CreateSignatureArgs[] = [];
  const created: CreateActionArgs[] = [];
  const base = {
    createSignature: async (args: CreateSignatureArgs) => {
      signed.push(args);
      return { signature: [1] };
    },
    createAction: async (args: CreateActionArgs) => {
      created.push(args);
      return { txid: 'ab'.repeat(32) };
    },
  } as unknown as WalletInterface;
  const manager = new AppPermissionsManager(
    base,
    ADMIN,
    { encryptWalletMetadata: false, seekSpendingPermissions: false },
    { store: new InMemoryPermissionStore() },
    async (request) => {
      asked.push(request);
      if (answer instanceof Error) throw answer;
      return answer;
    },
  );
  return { manager, asked, signed, created };
};

const request = (protocolID: WalletProtocol): CreateSignatureArgs => ({
  protocolID,
  keyID: '1sat 0',
  counterparty: 'self',
  hashToDirectlySign: Array(32).fill(7),
});

test('a page is known by its own host, and never as the wallet', () => {
  expect(isPageOriginator('app.example', 'https://app.example', ADMIN)).toBe(true);
  expect(isPageOriginator('app.example:8080', 'http://app.example:8080', ADMIN)).toBe(true);
  expect(isPageOriginator('other.example', 'https://app.example', ADMIN)).toBe(false);
  expect(isPageOriginator(ADMIN, `http://${ADMIN}`, ADMIN)).toBe(false);
  expect(isPageOriginator(`${ADMIN}:8080`, `http://${ADMIN}:8080`, ADMIN)).toBe(false);
});

describe('a signature with an item key', () => {
  test('reads the protocol name as the key deriver does', () => {
    for (const name of ['onesat', 'OneSat', ' onesat ', 'p 1sat', 'P 1Sat']) {
      expect(isItemKeyProtocol([0, name])).toBe(true);
      expect(isItemKeyProtocol([2, name])).toBe(true);
    }
    for (const name of ['onesats', 'p 1sat probe', 'message signing']) {
      expect(isItemKeyProtocol([0, name])).toBe(false);
    }
  });

  test('asks an app every time, and signs the request it asked about', async () => {
    const { manager, asked, signed } = setup(true);
    const args = request([0, 'onesat']);
    expect(await manager.createSignature(args, APP)).toEqual({ signature: [1] });
    await manager.createSignature(request([0, 'p 1sat']), APP);
    expect(asked.map(({ kind, originator }) => [kind, originator])).toEqual([
      ['signature', APP],
      ['signature', APP],
    ]);
    expect(signed[0]).toBe(args);
  });

  test('is refused when the window is declined or closed', async () => {
    for (const answer of [false, new Error('User dismissed the request')]) {
      const { manager, asked, signed } = setup(answer);
      await expect(manager.createSignature(request([0, 'onesat']), APP)).rejects.toThrow();
      await expect(manager.createSignature(request([0, 'p 1sat']), APP)).rejects.toThrow();
      expect(asked).toHaveLength(2);
      expect(signed).toHaveLength(0);
    }
  });

  test('passes through for the wallet itself, and for other protocols', async () => {
    const { manager, asked, signed } = setup(false);
    await manager.createSignature(request([0, 'onesat']), ADMIN);
    await manager.createSignature(request([0, 'other name']), APP);
    expect(asked).toHaveLength(0);
    expect(signed).toHaveLength(2);
  });
});

describe('an action', () => {
  test('names each held item once, by its bare ID', () => {
    expect(namesEachItemOnce(undefined)).toBe(true);
    expect(namesEachItemOnce(['p 1sat create', 'a label'])).toBe(true);
    expect(namesEachItemOnce(['p 1sat input id a', 'p bsv21 input id b', 'p 1sat input id a'])).toBe(true);
    expect(namesEachItemOnce(['p 1sat input id id:a'])).toBe(false);
    expect(namesEachItemOnce(['p 1sat input id a', 'p opns input id a'])).toBe(false);
  });

  test('from an app is handed on with the BRC-100 fields only', async () => {
    const { manager, created } = setup(true);
    const args = { description: 'a payment', extra: 1 } as CreateActionArgs;
    await manager.createAction(args, APP);
    await manager.createAction(args, ADMIN);
    expect(created[0]).toMatchObject({ description: 'a payment' });
    expect(created[0]).not.toHaveProperty('extra');
    expect(created[1]).toHaveProperty('extra', 1);
    await expect(manager.createAction({ ...args, labels: ['p 1sat input id id:a'] }, APP)).rejects.toThrow(
      /named once/,
    );
  });
});
