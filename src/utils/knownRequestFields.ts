/** Any object, a list included: a list can carry named fields too. */
const fieldsOf = (value: unknown): Record<string, unknown> | null =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;

/**
 * The request fields BRC-100 defines. Only these are handed on from an app.
 * The rest are dropped, not refused, since honest apps send fields of their
 * own along.
 */
const KNOWN_REQUEST_FIELDS: Record<
  string,
  {
    top: readonly string[];
    nested: Record<string, readonly string[]>;
    spends?: readonly string[];
  }
> = {
  createAction: {
    top: ['description', 'inputBEEF', 'inputs', 'outputs', 'lockTime', 'version', 'labels', 'options'],
    nested: {
      inputs: ['outpoint', 'inputDescription', 'unlockingScript', 'unlockingScriptLength', 'sequenceNumber'],
      outputs: ['lockingScript', 'satoshis', 'outputDescription', 'basket', 'customInstructions', 'tags'],
    },
  },
  signAction: {
    top: ['reference', 'spends', 'options'],
    nested: {},
    spends: ['unlockingScript', 'sequenceNumber'],
  },
};

const KNOWN_OPTION_FIELDS: Record<string, readonly string[]> = {
  createAction: [
    'signAndProcess',
    'acceptDelayedBroadcast',
    'trustSelf',
    'knownTxids',
    'returnTXIDOnly',
    'noSend',
    'noSendChange',
    'sendWith',
    'randomizeOutputs',
  ],
  signAction: ['acceptDelayedBroadcast', 'returnTXIDOnly', 'noSend', 'sendWith'],
};

const pick = (source: Record<string, unknown>, keys: readonly string[]): Record<string, unknown> => {
  const out: Record<string, unknown> = {};
  for (const key of keys) if (Object.hasOwn(source, key) && source[key] !== undefined) out[key] = source[key];
  return out;
};

/** Known fields only, for each item of a list; anything else is left as it is. */
const pickEach = (value: unknown, keys: readonly string[]): unknown =>
  Array.isArray(value)
    ? value.map((item) => {
        const fields = fieldsOf(item);
        return fields ? pick(fields, keys) : item;
      })
    : value;

/**
 * An app's `createAction` or `signAction` request with only the known
 * fields, at the top level and inside `inputs`, `outputs`, `options` and
 * `spends`. Other methods and a missing request are returned as they are.
 */
export function onlyKnownRequestFields<T>(method: string, args: T): T {
  const known = KNOWN_REQUEST_FIELDS[method];
  const top = fieldsOf(args);
  if (!(known && top)) return args;
  const next = pick(top, known.top);
  for (const [field, keys] of Object.entries(known.nested))
    if (field in next) next[field] = pickEach(next[field], keys);
  const options = fieldsOf(next.options);
  if (options) next.options = pick(options, KNOWN_OPTION_FIELDS[method] ?? []);
  const spends = fieldsOf(next.spends);
  if (spends && known.spends) {
    next.spends = Object.fromEntries(
      Object.entries(spends).map(([index, spend]) => {
        const fields = fieldsOf(spend);
        return [index, fields ? pick(fields, known.spends ?? []) : spend];
      }),
    );
  }
  return next as T;
}
