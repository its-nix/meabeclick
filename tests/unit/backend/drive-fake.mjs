// An in-memory DriveApi for tests (not a test file itself).
import { DriveError } from '../../../frontend/lib/server/drive/api.ts';

export function fakeDrive() {
  let n = 0;
  const calls = [];
  const files = new Map(); // id -> { name, parentId, mimeType, bytes, appProperties, trashed }
  const fail = {}; // method -> code to throw once
  const maybeFail = method => {
    if (fail[method]) {
      const code = fail[method];
      delete fail[method];
      throw new DriveError(code);
    }
  };
  const api = {
    async createFolder(name, parentId, appProperties) {
      calls.push({ op: 'createFolder', name, parentId, appProperties });
      maybeFail('createFolder');
      await new Promise(r => setTimeout(r, 1));
      const id = `f${++n}`;
      files.set(id, { name, parentId, folder: true, appProperties });
      return { id };
    },
    async upload(f) {
      calls.push({ op: 'upload', name: f.name, parentId: f.parentId, mimeType: f.mimeType, appProperties: f.appProperties });
      maybeFail('upload');
      const id = api.nextId ? api.nextId() : `f${++n}`;
      files.set(id, { ...f, bytes: new Uint8Array(f.bytes), trashed: false });
      return { id, size: f.bytes.byteLength };
    },
    async download(id) {
      calls.push({ op: 'download', id });
      maybeFail('download');
      const f = files.get(id);
      if (!f || f.trashed) throw new DriveError('not-found');
      return new Uint8Array(f.bytes);
    },
    async move(id, from, to) {
      calls.push({ op: 'move', id, from, to });
      maybeFail('move');
      files.get(id).parentId = to;
    },
    async rename(id, name) {
      calls.push({ op: 'rename', id, name });
      files.get(id).name = name;
    },
    async trash(id) {
      calls.push({ op: 'trash', id });
      maybeFail('trash');
      const f = files.get(id);
      if (f) f.trashed = true;
    },
    async shareAsViewer(id, email) {
      calls.push({ op: 'share', id, email });
      maybeFail('share');
      return { permissionId: `p-${email}` };
    },
  };
  return { api, calls, files, fail };
}
