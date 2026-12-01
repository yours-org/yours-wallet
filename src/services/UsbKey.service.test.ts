import { describe, expect, test } from 'bun:test';
import { probeHandles } from './UsbKey.service';
import type { UsbSecurity } from './types/chromeStorage.types';
import {
  computeMasterCheck,
  newMaster,
  newStickId,
  newStickSecret,
  serializeStickFile,
  wrapMaster,
} from '../utils/usbCrypto';

const never = new Promise<never>(() => {});

type Perm = 'granted' | 'denied' | 'prompt';

/** A directory handle stand-in: a permission answer (or none) and a key file (or none). */
const fakeHandle = (perm: Perm | 'hang', fileText?: string | 'hang'): FileSystemDirectoryHandle =>
  ({
    name: 'STICK',
    queryPermission: () => (perm === 'hang' ? never : Promise.resolve(perm)),
    getDirectoryHandle: () =>
      Promise.resolve({
        getFileHandle: () =>
          fileText === 'hang'
            ? never
            : fileText === undefined
              ? Promise.reject(new DOMException('missing', 'NotFoundError'))
              : Promise.resolve({
                  getFile: () => Promise.resolve({ size: fileText.length, text: () => Promise.resolve(fileText) }),
                }),
      }),
  }) as unknown as FileSystemDirectoryHandle;

const security = async (): Promise<{ usb: UsbSecurity; fileText: string; id: string }> => {
  const master = newMaster();
  const id = newStickId();
  const secret = newStickSecret();
  const usb: UsbSecurity = {
    enabled: true,
    version: 1,
    kdfVersion: 1,
    masterCheck: await computeMasterCheck(master),
    sticks: [{ id, label: 'Blue', wrappedMaster: await wrapMaster(master, secret, id), addedAt: '2026-01-01' }],
  };
  return { usb, id, fileText: serializeStickFile({ format: 'yours-usb-key', version: 1, id, secret }) };
};

describe('probeHandles', () => {
  test('a handle Chrome never answers for is reported as stalled, not spun on', async () => {
    const { usb, id } = await security();
    const result = await probeHandles([[id, fakeHandle('hang')]], usb, 20);
    expect(result).toEqual({ status: 'stalled', stickIds: [id] });
  });

  test('a drive that never answers a read is stalled too', async () => {
    const { usb, id } = await security();
    const result = await probeHandles([[id, fakeHandle('granted', 'hang')]], usb, 20);
    expect(result).toEqual({ status: 'stalled', stickIds: [id] });
  });

  test('a readable key still opens the master when a sibling handle stalls', async () => {
    const { usb, id, fileText } = await security();
    const usb2: UsbSecurity = { ...usb, sticks: [...usb.sticks, { ...usb.sticks[0], id: 'deadbeefdeadbeef' }] };
    const result = await probeHandles(
      [
        ['deadbeefdeadbeef', fakeHandle('hang')],
        [id, fakeHandle('granted', fileText)],
      ],
      usb2,
      20,
    );
    expect(result.status).toBe('ok');
    if (result.status === 'ok') expect(result.stickId).toBe(id);
  });

  test('a click Chrome can grant outranks a stall', async () => {
    const { usb, id } = await security();
    const usb2: UsbSecurity = { ...usb, sticks: [...usb.sticks, { ...usb.sticks[0], id: 'deadbeefdeadbeef' }] };
    const result = await probeHandles(
      [
        [id, fakeHandle('hang')],
        ['deadbeefdeadbeef', fakeHandle('prompt')],
      ],
      usb2,
      20,
    );
    expect(result).toEqual({ status: 'permission', stickIds: ['deadbeefdeadbeef'] });
  });

  test('a granted handle with no key file is absent', async () => {
    const { usb, id } = await security();
    expect(await probeHandles([[id, fakeHandle('granted')]], usb, 20)).toEqual({ status: 'absent' });
  });
});
