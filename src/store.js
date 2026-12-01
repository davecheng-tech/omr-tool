// On-device storage (IndexedDB). Nothing here ever leaves the browser.
//
// quizzes: { id, title, createdAt, sheet, versions: ['A', ...],
//            key: { A: [[accepted choices], ...] }, points: [n, ...] }
// papers:  { id, quizId, createdAt, source, sheet, version, versionStatus,
//            answers: [[choices], ...], statuses: [...], bubbleMm, versionMm,
//            image: Blob (straightened card, IMAGE_PX_PER_MM), label }

const DB_NAME = 'omr-tool';
const DB_VERSION = 1;
export const IMAGE_PX_PER_MM = 6;

let opening = null;
function open() {
  opening ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      db.createObjectStore('quizzes', { keyPath: 'id' });
      db.createObjectStore('papers', { keyPath: 'id' }).createIndex('quizId', 'quizId');
    };
    req.onsuccess = () => {
      const db = req.result;
      // Another tab is deleting or upgrading the database: let it.
      db.onversionchange = () => {
        db.close();
        opening = null;
      };
      resolve(db);
    };
    req.onerror = () => reject(req.error);
  });
  return opening;
}

async function run(store, mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const req = fn(tx.objectStore(store));
    tx.oncomplete = () => resolve(req?.result);
    tx.onerror = () => reject(tx.error);
  });
}

export const quizzes = {
  all: () => run('quizzes', 'readonly', (s) => s.getAll()),
  get: (id) => run('quizzes', 'readonly', (s) => s.get(id)),
  put: (quiz) => run('quizzes', 'readwrite', (s) => s.put(quiz)),
  async delete(id) {
    for (const p of await papers.byQuiz(id)) await papers.delete(p.id);
    return run('quizzes', 'readwrite', (s) => s.delete(id));
  },
};

export const papers = {
  byQuiz: (quizId) => run('papers', 'readonly', (s) => s.index('quizId').getAll(quizId)),
  get: (id) => run('papers', 'readonly', (s) => s.get(id)),
  put: (paper) => run('papers', 'readwrite', (s) => s.put(paper)),
  delete: (id) => run('papers', 'readwrite', (s) => s.delete(id)),
};

export const newId = () => crypto.randomUUID();

// Ask the browser not to evict our data (Safari otherwise may after 7 days
// without a visit). Returns true if granted.
export async function persist() {
  try {
    return (await navigator.storage?.persisted?.()) || (await navigator.storage?.persist?.()) || false;
  } catch {
    return false;
  }
}

// A new quiz for a sheet (a normalised layout config).
export function makeQuiz(title, sheet) {
  const versions = sheet.versions ? 'ABCD'.slice(0, sheet.versions).split('') : ['A'];
  return {
    id: newId(),
    title: title || 'Untitled quiz',
    createdAt: Date.now(),
    sheet,
    versions,
    key: Object.fromEntries(versions.map((v) => [v, Array.from({ length: sheet.questions }, () => [])])),
    points: Array(sheet.questions).fill(1),
  };
}

// Deletes every quiz, key, paper and image stored by this app in this
// browser. Irreversible.
export async function deleteAllData() {
  const db = await open();
  db.close();
  opening = null;
  await new Promise((resolve, reject) => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = resolve;
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('Close the app’s other tabs, then try again.'));
  });
}
