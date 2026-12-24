/**
 * A robot sent straight from Snakie. The editor's page is cut off from the page that opened it (the kernel's threads
 * need that), so Snakie opens `/api/receive` instead (server/bettercad/receive.py): a small page that is not cut off,
 * takes the .zip, leaves it here in this browser and goes on to "#/robot". Nothing goes to the server.
 *
 * It has a database of its own, so the page can write to it without knowing the editor's stores or their version.
 * `receive.py` writes the same names.
 */
export const HANDOFF_DB = "bettercad-handoff";
export const HANDOFF_STORE = "robots";
export const HANDOFF_KEY = "latest";

export interface SentRobot {
  name: string;
  zip: ArrayBuffer;
}

/** The robot waiting to be opened, taken out so a reload doesn't open it again. Undefined when there's none. */
export async function takeRobot(): Promise<SentRobot | undefined> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const r = indexedDB.open(HANDOFF_DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(HANDOFF_STORE);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
  try {
    return await new Promise<SentRobot | undefined>((resolve, reject) => {
      const tx = db.transaction(HANDOFF_STORE, "readwrite");
      const got = tx.objectStore(HANDOFF_STORE).get(HANDOFF_KEY);
      tx.objectStore(HANDOFF_STORE).delete(HANDOFF_KEY);
      tx.oncomplete = () => resolve(got.result as SentRobot | undefined);
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}
