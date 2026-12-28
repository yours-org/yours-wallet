/**
 * USB key security — drive access. Extension pages only (popup, prompt
 * window, USB window): the File System Access API needs a document, and the
 * picker plus permission prompts need a user gesture.
 *
 * The drive holds one file, `.yours/usb-key.json`, with a stick id and a
 * random secret. Directory handles live in their own IndexedDB database so
 * they survive popup restarts; Chrome still asks the user to re-confirm
 * access after a browser restart (`queryPermission` reports 'prompt').
 *
 * Every step that waits on Chrome or the drive is bounded (`PROBE_STEP_TIMEOUT_MS`).
 * Chrome has been seen never answering `queryPermission` for a handle it
 * persisted across an update; a probe that waited on it would spin forever and
 * the user would have no way out. A stalled step reports `stalled`, and every
 * screen turns that into "Find my USB key": a fresh pick replaces the handle.
 */
import { openDB, type IDBPDatabase } from 'idb';
import type { UsbSecurity, UsbStickEntry } from './types/chromeStorage.types';
import {
  parseStickFile,
  serializeStickFile,
  unwrapMaster,
  verifyMasterCheck,
  USB_FILE_DIR,
  USB_FILE_FORMAT,
  USB_FILE_MAX_BYTES,
  USB_FILE_NAME,
  USB_FILE_VERSION,
  type UsbStickFile,
} from '../utils/usbCrypto';

// --- Ambient types: the File System Access API pieces lib.dom does not declare ---

type PermissionMode = 'read' | 'readwrite';
type HandlePermissionState = 'granted' | 'denied' | 'prompt';

interface PermissionCapableHandle extends FileSystemDirectoryHandle {
  queryPermission(descriptor?: { mode?: PermissionMode }): Promise<HandlePermissionState>;
  requestPermission(descriptor?: { mode?: PermissionMode }): Promise<HandlePermissionState>;
}

type DirectoryPicker = (options?: {
  id?: string;
  mode?: PermissionMode;
  startIn?: unknown;
}) => Promise<FileSystemDirectoryHandle>;

export const USB_HANDLE_DB_NAME = 'yours-usb-handles';
/** The longest one probe step (a database read, Chrome's permission answer, a file read) may take. */
export const PROBE_STEP_TIMEOUT_MS = 4000;

class StallError extends Error {
  constructor(step: string) {
    super(`USB probe step stalled: ${step}`);
    this.name = 'StallError';
  }
}

const isStall = (e: unknown): boolean => e instanceof StallError;

/** Resolve with `p`, or reject with a StallError once `ms` pass. The pending promise is left alone. */
const bounded = <T>(p: Promise<T>, ms: number, step: string): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new StallError(step)), ms);
    p.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      },
    );
  });
const HANDLE_STORE = 'handles';
const PICKER_ID = 'yours-usb-key';

export const isUsbSupported = (): boolean =>
  typeof window !== 'undefined' &&
  typeof (window as unknown as { showDirectoryPicker?: unknown }).showDirectoryPicker === 'function';

const openHandleDb = (): Promise<IDBPDatabase> =>
  openDB(USB_HANDLE_DB_NAME, 1, {
    upgrade(db) {
      if (!db.objectStoreNames.contains(HANDLE_STORE)) db.createObjectStore(HANDLE_STORE);
    },
  });

export const saveHandle = async (stickId: string, handle: FileSystemDirectoryHandle): Promise<void> => {
  const db = await openHandleDb();
  try {
    await db.put(HANDLE_STORE, handle, stickId);
  } finally {
    db.close();
  }
};

export const getHandle = async (stickId: string): Promise<FileSystemDirectoryHandle | undefined> => {
  const db = await openHandleDb();
  try {
    return (await db.get(HANDLE_STORE, stickId)) as FileSystemDirectoryHandle | undefined;
  } finally {
    db.close();
  }
};

export const getAllHandles = async (): Promise<Map<string, FileSystemDirectoryHandle>> => {
  const db = await openHandleDb();
  try {
    const keys = (await db.getAllKeys(HANDLE_STORE)) as string[];
    const values = (await db.getAll(HANDLE_STORE)) as FileSystemDirectoryHandle[];
    return new Map(keys.map((k, i) => [k, values[i]]));
  } finally {
    db.close();
  }
};

export const deleteHandle = async (stickId: string): Promise<void> => {
  const db = await openHandleDb();
  try {
    await db.delete(HANDLE_STORE, stickId);
  } finally {
    db.close();
  }
};

/** Drop the whole handle store. Used on disable and on restore. */
export const clearHandles = async (): Promise<void> => {
  await new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase(USB_HANDLE_DB_NAME);
    req.onsuccess = () => resolve();
    req.onerror = () => resolve();
    req.onblocked = () => resolve();
  });
};

/** Opens the OS folder picker. Must be called from a click handler in a page that survives blur. */
export const pickDrive = async (): Promise<FileSystemDirectoryHandle> => {
  const picker = (window as unknown as { showDirectoryPicker: DirectoryPicker }).showDirectoryPicker;
  return picker({ id: PICKER_ID, mode: 'readwrite' });
};

export const queryHandlePermission = async (handle: FileSystemDirectoryHandle): Promise<HandlePermissionState> => {
  try {
    return await (handle as PermissionCapableHandle).queryPermission({ mode: 'readwrite' });
  } catch {
    return 'denied';
  }
};

// Which registered key last read successfully, and which one we last asked
// Chrome about. Chrome grants one handle per user gesture and shows its bubble
// even for a drive that is not mounted, so when several keys need access the
// choice of which to ask for decides whether the click succeeds. localStorage
// is shared by every extension page and survives popup restarts.
const LAST_PRESENT_KEY = 'yours-usb-last-present';
const LAST_ATTEMPT_KEY = 'yours-usb-last-attempt';

const lsGet = (key: string): string | undefined => {
  try {
    return localStorage.getItem(key) ?? undefined;
  } catch {
    return undefined;
  }
};

const lsSet = (key: string, value: string | undefined): void => {
  try {
    if (value === undefined) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Storage unavailable; ordering just falls back to list order.
  }
};

/**
 * Ask Chrome for access to ONE of the given keys, the one most likely to be
 * plugged in: the key that last read successfully, unless that is the key we
 * just asked about without success, in which case move on to the next. Each
 * call must run inside a user gesture. Callers re-probe afterwards.
 */
export const requestNextStickPermission = async (stickIds: string[]): Promise<void> => {
  if (stickIds.length === 0) return;
  const lastPresent = lsGet(LAST_PRESENT_KEY);
  const lastAttempt = lsGet(LAST_ATTEMPT_KEY);
  let ordered = [...stickIds];
  // Still needing permission after we asked means that request did not stick
  // (drive not mounted, or the bubble dismissed): try another key first.
  if (lastAttempt && ordered.length > 1 && ordered.includes(lastAttempt)) {
    ordered = [...ordered.filter((id) => id !== lastAttempt), lastAttempt];
  }
  if (lastPresent && lastPresent !== lastAttempt && ordered.includes(lastPresent)) {
    ordered = [lastPresent, ...ordered.filter((id) => id !== lastPresent)];
  }
  const id = ordered[0];
  lsSet(LAST_ATTEMPT_KEY, id);
  const handle = await getHandle(id);
  if (handle) await requestHandlePermission(handle);
};

/** Needs a user gesture. Returns true when access is granted. */
export const requestHandlePermission = async (handle: FileSystemDirectoryHandle): Promise<boolean> => {
  try {
    return (await (handle as PermissionCapableHandle).requestPermission({ mode: 'readwrite' })) === 'granted';
  } catch {
    return false;
  }
};

/** Read and strictly parse the stick file. Null when missing, unreadable, oversized, or malformed. */
export const readStickFile = async (drive: FileSystemDirectoryHandle): Promise<UsbStickFile | null> => {
  try {
    const dir = await drive.getDirectoryHandle(USB_FILE_DIR);
    const fileHandle = await dir.getFileHandle(USB_FILE_NAME);
    const file = await fileHandle.getFile();
    if (file.size > USB_FILE_MAX_BYTES) return null;
    return parseStickFile(await file.text());
  } catch {
    return null;
  }
};

export const writeStickFile = async (drive: FileSystemDirectoryHandle, contents: UsbStickFile): Promise<void> => {
  const dir = await drive.getDirectoryHandle(USB_FILE_DIR, { create: true });
  const fileHandle = await dir.getFileHandle(USB_FILE_NAME, { create: true });
  const writable = await fileHandle.createWritable();
  try {
    await writable.write(serializeStickFile(contents));
  } finally {
    await writable.close();
  }
};

/** Best effort. The file is harmless once its wrapper is gone, so failure here is not fatal. */
export const deleteStickFile = async (drive: FileSystemDirectoryHandle): Promise<boolean> => {
  try {
    const dir = await drive.getDirectoryHandle(USB_FILE_DIR);
    await dir.removeEntry(USB_FILE_NAME);
    try {
      await drive.removeEntry(USB_FILE_DIR);
    } catch {
      // Directory not empty or already gone; leave it.
    }
    return true;
  } catch {
    return false;
  }
};

export const makeStickFile = (id: string, secret: string): UsbStickFile => ({
  format: USB_FILE_FORMAT,
  version: USB_FILE_VERSION,
  id,
  secret,
});

// --- Probing: "is a registered stick present, and does it open the master?" ---

export type StickProbe =
  | { status: 'ok'; stickId: string; master: string; handle: FileSystemDirectoryHandle }
  /** A saved handle exists but Chrome wants the user to re-confirm access (after a browser restart). */
  | { status: 'permission'; stickIds: string[] }
  /** Handles exist but none currently reads a matching, valid file (drive unplugged, renamed, or file damaged). */
  | { status: 'absent' }
  /** No handle saved on this browser profile for any registered stick. */
  | { status: 'no-handles' }
  /**
   * Chrome (or the drive) stopped answering for a saved handle. Not a missing
   * key: nothing can be said about the drive until the handle is replaced by a
   * fresh pick ("Find my USB key").
   */
  | { status: 'stalled'; stickIds: string[] };

const unwrapFromFile = async (
  file: UsbStickFile,
  usbSecurity: UsbSecurity,
): Promise<{ entry: UsbStickEntry; master: string } | null> => {
  const entry = usbSecurity.sticks.find((s) => s.id === file.id);
  if (!entry) return null;
  try {
    const master = await unwrapMaster(entry.wrappedMaster, file.secret, entry.id);
    if (!(await verifyMasterCheck(master, usbSecurity.masterCheck))) return null;
    return { entry, master };
  } catch {
    return null;
  }
};

/**
 * Try every saved handle for the registered sticks. A file with the right id
 * but a wrong secret does not count as present: the master must unwrap and
 * pass the verifier.
 */
export const probeSticks = async (usbSecurity: UsbSecurity): Promise<StickProbe> => {
  let handles: Map<string, FileSystemDirectoryHandle>;
  try {
    handles = await bounded(getAllHandles(), PROBE_STEP_TIMEOUT_MS, 'handle database');
  } catch (e) {
    if (!isStall(e)) throw e;
    console.warn('[UsbKey] the handle database did not answer; offering a fresh pick');
    return { status: 'stalled', stickIds: usbSecurity.sticks.map((s) => s.id) };
  }
  const registered = new Set(usbSecurity.sticks.map((s) => s.id));
  const candidates = [...handles.entries()].filter(([id]) => registered.has(id));
  return probeHandles(candidates, usbSecurity);
};

/**
 * The probe over given handles (exported for tests). First `ok` wins. With no
 * ok: `permission` when any handle wants a click, else `stalled` when any
 * handle never answered, else `absent`.
 */
export const probeHandles = async (
  candidates: [string, FileSystemDirectoryHandle][],
  usbSecurity: UsbSecurity,
  timeoutMs = PROBE_STEP_TIMEOUT_MS,
): Promise<StickProbe> => {
  if (candidates.length === 0) return { status: 'no-handles' };

  const needPermission: string[] = [];
  const stalled: string[] = [];
  for (const [stickId, handle] of candidates) {
    let perm: HandlePermissionState;
    try {
      perm = await bounded(queryHandlePermission(handle), timeoutMs, 'queryPermission');
    } catch (e) {
      if (!isStall(e)) throw e;
      console.warn(`[UsbKey] Chrome did not answer queryPermission for key ${stickId}`);
      stalled.push(stickId);
      continue;
    }
    if (perm === 'prompt') {
      needPermission.push(stickId);
      continue;
    }
    if (perm !== 'granted') continue;
    let file: UsbStickFile | null;
    try {
      file = await bounded(readStickFile(handle), timeoutMs, 'read key file');
    } catch (e) {
      if (!isStall(e)) throw e;
      console.warn(`[UsbKey] the drive did not answer a read for key ${stickId}`);
      stalled.push(stickId);
      continue;
    }
    if (!file) continue;
    const opened = await unwrapFromFile(file, usbSecurity);
    if (opened) {
      lsSet(LAST_PRESENT_KEY, opened.entry.id);
      lsSet(LAST_ATTEMPT_KEY, undefined);
      return { status: 'ok', stickId: opened.entry.id, master: opened.master, handle };
    }
  }
  if (needPermission.length > 0) return { status: 'permission', stickIds: needPermission };
  if (stalled.length > 0) return { status: 'stalled', stickIds: stalled };
  return { status: 'absent' };
};

/**
 * Every registered stick that currently reads and opens the master. For the
 * settings list, where more than one key may be plugged in at once;
 * `probeSticks` stops at the first match because that is all unlock needs.
 */
export const listPresentSticks = async (
  usbSecurity: UsbSecurity,
): Promise<{ present: string[]; needPermission: string[] }> => {
  const handles = await getAllHandles();
  const registered = new Set(usbSecurity.sticks.map((s) => s.id));
  const present: string[] = [];
  const needPermission: string[] = [];
  for (const [stickId, handle] of handles) {
    if (!registered.has(stickId)) continue;
    let perm: HandlePermissionState;
    try {
      perm = await bounded(queryHandlePermission(handle), PROBE_STEP_TIMEOUT_MS, 'queryPermission');
    } catch (e) {
      if (!isStall(e)) throw e;
      continue;
    }
    if (perm === 'prompt') {
      // Chrome grants one handle per user gesture, so a second key often sits
      // here until the user clicks for it specifically.
      needPermission.push(stickId);
      continue;
    }
    if (perm !== 'granted') continue;
    let file: UsbStickFile | null;
    try {
      file = await bounded(readStickFile(handle), PROBE_STEP_TIMEOUT_MS, 'read key file');
    } catch (e) {
      if (!isStall(e)) throw e;
      continue;
    }
    if (!file || file.id !== stickId) continue;
    if (await unwrapFromFile(file, usbSecurity)) present.push(stickId);
  }
  return { present, needPermission };
};

/**
 * Open a freshly picked drive and, if it carries a file for a registered
 * stick, save the handle under that id and unwrap. Used by "Find my USB key".
 */
export const adoptPickedDrive = async (
  drive: FileSystemDirectoryHandle,
  usbSecurity: UsbSecurity,
): Promise<StickProbe> => {
  const file = await readStickFile(drive);
  if (!file) return { status: 'absent' };
  const opened = await unwrapFromFile(file, usbSecurity);
  if (!opened) return { status: 'absent' };
  await saveHandle(opened.entry.id, drive);
  return { status: 'ok', stickId: opened.entry.id, master: opened.master, handle: drive };
};

// --- The dedicated USB window ---

export type UsbWindowMode = 'enroll' | 'add' | 'repick' | 'rotate' | 'disable' | 'unlock' | 'restore';

/**
 * Picker and permission prompts must run in a page that survives focus loss.
 * The browser-action popup closes on blur, so every such flow opens usb.html
 * as its own window. Pages call this directly; it needs no background help.
 */
export const openUsbWindow = async (mode: UsbWindowMode, options?: { viaRecovery?: boolean }): Promise<void> => {
  const url = chrome.runtime.getURL('usb.html') + `?mode=${mode}${options?.viaRecovery ? '&via=recovery' : ''}`;
  const existing = (await chrome.windows.getAll({ populate: true })).find((w) =>
    w.tabs?.some((t) => t.url?.startsWith(chrome.runtime.getURL('usb.html'))),
  );
  if (existing?.id) {
    const tab = existing.tabs?.find((t) => t.url?.startsWith(chrome.runtime.getURL('usb.html')));
    if (tab?.id) await chrome.tabs.update(tab.id, { url });
    await chrome.windows.update(existing.id, { focused: true });
    return;
  }
  await chrome.windows.create({ url, type: 'popup', width: 460, height: 640 });
};
