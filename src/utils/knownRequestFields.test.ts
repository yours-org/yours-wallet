import assert from 'node:assert/strict';
import { describe, it } from 'bun:test';
import { onlyKnownRequestFields } from './knownRequestFields';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

describe('only the known request fields are handed on', () => {
  it('keeps every known field and drops the rest, at each level', () => {
    const request = {
      description: 'a payment',
      inputBEEF: [1, 2, 3],
      inputs: [
        {
          outpoint: `${'ab'.repeat(32)}.0`,
          inputDescription: 'a coin',
          unlockingScript: '00',
          unlockingScriptLength: 108,
          sequenceNumber: 5,
          extra: 1,
        },
      ],
      outputs: [
        {
          lockingScript: '51',
          satoshis: 1,
          outputDescription: 'payment',
          basket: '1sat',
          customInstructions: '{}',
          tags: ['a'],
          note: 'x',
        },
      ],
      lockTime: 0,
      version: 1,
      labels: ['p 1sat input id x'],
      options: {
        signAndProcess: true,
        acceptDelayedBroadcast: false,
        trustSelf: 'known',
        knownTxids: [],
        returnTXIDOnly: false,
        noSend: false,
        noSendChange: [],
        sendWith: [],
        randomizeOutputs: false,
        retries: 2,
      },
      anything: 'else',
    };
    const next: Any = onlyKnownRequestFields('createAction', request);
    assert.deepEqual(Object.keys(next).sort(), [
      'description',
      'inputBEEF',
      'inputs',
      'labels',
      'lockTime',
      'options',
      'outputs',
      'version',
    ]);
    assert.deepEqual(next.inputs[0], {
      outpoint: `${'ab'.repeat(32)}.0`,
      inputDescription: 'a coin',
      unlockingScript: '00',
      unlockingScriptLength: 108,
      sequenceNumber: 5,
    });
    assert.equal(next.outputs[0].note, undefined);
    assert.equal(next.outputs[0].customInstructions, '{}');
    assert.equal(next.options.retries, undefined);
    assert.equal(next.options.randomizeOutputs, false);
    const signed: Any = onlyKnownRequestFields('signAction', {
      reference: 'cmVm',
      spends: { 0: { unlockingScript: '00', sequenceNumber: 1, x: 1 } },
      options: { noSend: true, y: 1 },
    });
    assert.deepEqual(signed, {
      reference: 'cmVm',
      spends: { 0: { unlockingScript: '00', sequenceNumber: 1 } },
      options: { noSend: true },
    });
    assert.equal(onlyKnownRequestFields('listOutputs', request), request);
  });

  it('reads a list in place of an object by its known fields too', () => {
    const list = (fields: object) => Object.assign([], fields);
    const next: Any = onlyKnownRequestFields('createAction', {
      description: 'a payment',
      inputs: [list({ outpoint: `${'ab'.repeat(32)}.0`, extra: 1 })],
      outputs: Object.assign([list({ satoshis: 1, extra: 1 })], { extra: 1 }),
      options: list({ noSend: true, extra: 1 }),
    });
    assert.deepEqual(next, {
      description: 'a payment',
      inputs: [{ outpoint: `${'ab'.repeat(32)}.0` }],
      outputs: [{ satoshis: 1 }],
      options: { noSend: true },
    });
    const signed: Any = onlyKnownRequestFields('signAction', {
      reference: 'cmVm',
      spends: [list({ unlockingScript: '00', extra: 1 })],
      options: list({ noSend: true, extra: 1 }),
    });
    assert.deepEqual(signed, {
      reference: 'cmVm',
      spends: { 0: { unlockingScript: '00' } },
      options: { noSend: true },
    });
  });
});
