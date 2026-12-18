const fs = require('node:fs');
const {createHash, randomUUID} = require('node:crypto');

const memoryWarning = '系统安全存储不可用，本次网易云登录仅在内存中保留，退出应用后需重新登录。';
const lockedWarning = '无法读取已保存的网易云登录，原文件已保留。请解锁系统密钥后重启，或先清除旧登录。';
const migrationWarning = '旧版网易云登录未能迁移，原文件仍为明文。请检查系统密钥和磁盘权限后重启，或清除旧登录。';
const fingerprint = data => data === null ? null : createHash('sha256').update(data).digest('hex');

function read(file) {
  try {
    if (!fs.lstatSync(file).isFile()) throw Error();
    return fs.readFileSync(file);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw Error(lockedWarning);
  }
}

function valid(auth) {
  return auth && typeof auth.cookie === 'string' && !!auth.cookie.trim() && !/[\r\n\0]/.test(auth.cookie) &&
    Object.keys(auth).every(k => ['cookie','profile','updatedAt'].includes(k)) &&
    (auth.updatedAt == null || Number.isFinite(auth.updatedAt)) &&
    (auth.profile == null || (typeof auth.profile === 'object' && !Array.isArray(auth.profile)));
}

// Electron 45 loads the OS key provider asynchronously after app readiness.
// On Linux, availability alone does not rule out the basic_text fallback.
async function available(storage) {
  try {
    if (!await storage.isAsyncEncryptionAvailable()) return false;
    if (process.platform === 'linux' || storage.getSelectedStorageBackend) {
      return ['gnome_libsecret','kwallet','kwallet5','kwallet6'].includes(storage.getSelectedStorageBackend());
    }
    return true;
  } catch { return false; }
}

async function decrypt(storage, bytes) {
  // Electron 45 can fall back to Chromium's PosixKeyProvider after selecting
  // a Linux keyring. Its v10 tag is not a fallback on Windows or macOS.
  if (storage.getSelectedStorageBackend && bytes.subarray(0,3).toString('latin1') === 'v10') throw Error();
  const result = await storage.decryptStringAsync(bytes);
  if (result?.isTemporarilyUnavailable || typeof result?.result !== 'string' ||
      bytes.equals(Buffer.from(result.result))) throw Error();
  return result;
}

async function seal(storage, auth) {
  const text = JSON.stringify(auth);
  const bytes = await storage.encryptStringAsync(text);
  if (!Buffer.isBuffer(bytes) || !bytes.length || bytes.includes(Buffer.from(text))) throw Error();
  // Verify a round trip before replacing the only copy of a legacy session.
  const check = await decrypt(storage, bytes);
  if (check.result !== text || check.shouldReEncrypt) throw Error();
  return Buffer.from(JSON.stringify({version:1,storage:'safeStorage',ciphertext:bytes.toString('base64')}));
}

function encryptedBytes(record) {
  if (record?.version !== 1 || record.storage !== 'safeStorage' || typeof record.ciphertext !== 'string' ||
      !record.ciphertext || Object.keys(record).length !== 3) throw Error();
  const bytes = Buffer.from(record.ciphertext,'base64');
  if (bytes.toString('base64') !== record.ciphertext) throw Error();
  return bytes;
}

function createNeteaseCredentials(file, storage) {
  let auth = null, mode = 'empty', warning = '', disk = null, ready;
  let cleared = 0, write = 0;
  function publish(next, state, reason = '') {
    auth = next;
    mode = state;
    warning = reason;
  }
  const get = () => auth && structuredClone(auth);

  // No generic JSON recovery: it could copy a plaintext cookie into a
  // .damaged file. The only bytes ever staged here are already encrypted.
  function unchanged() {
    if (fingerprint(read(file)) !== disk) throw Error('网易云登录文件已变化，请重启后重试。');
  }
  function replace(bytes) {
    const tmp = file + '.' + randomUUID() + '.tmp';
    try {
      fs.writeFileSync(tmp, bytes, {flag:'wx', mode:0o600, flush:true});
      unchanged();
      fs.renameSync(tmp,file);
      disk = fingerprint(bytes);
    } catch (error) {
      if (error.code !== 'EEXIST') {
        try { fs.unlinkSync(tmp); } catch {}
      }
      throw Error('无法安全保存网易云登录，原文件未改动。请检查磁盘权限后重试。');
    }
  }
  async function load() {
    const ticket = cleared;
    let legacy = false;
    try {
      const bytes = read(file);
      disk = fingerprint(bytes);
      if (!bytes) return;
      const record = JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/,''));
      if (record === null) return;
      legacy = !!valid(record);
      if (!storage || !await available(storage)) throw Error();
      if (ticket !== cleared) return;
      const decoded = legacy ? null : await decrypt(storage, encryptedBytes(record));
      const next = legacy ? record : JSON.parse(decoded.result);
      if (!valid(next)) throw Error();
      if (ticket !== cleared) return;
      if (legacy || decoded.shouldReEncrypt) {
        const sealed = await seal(storage,next);
        if (ticket !== cleared) return;
        replace(sealed);
      } else unchanged();
      publish(next,'encrypted');
    } catch {
      if (ticket === cleared) publish(null,'locked',legacy ? migrationWarning : lockedWarning);
    }
  }
  function prepare() {
    return ready ??= load();
  }

  function clear() {
    cleared++;
    write++;
    // A failed unlink must not let a later lazy initialization reopen the
    // previous file in this process. Only an explicit retry can unlock saves.
    ready = Promise.resolve();
    publish(null,'empty');
    try { fs.unlinkSync(file); }
    catch (error) {
      if (error.code !== 'ENOENT') {
        publish(null,'locked','已结束本次登录，但未能删除网易云登录文件。重启可能恢复旧登录，请检查磁盘权限后再次清除。');
        throw Error(warning);
      }
    }
    disk = null;
    return null;
  }

  function save(value, current = () => true) {
    if (value == null) return clear();
    if (!valid(value)) throw Error('网易云登录信息无效。');
    if (!current()) return false;
    const next = structuredClone(value);
    const ticket = ++write;
    const active = () => ticket === write && current();
    const initialized = prepare();
    // A host without safeStorage (including headless tests) still supports
    // synchronous, process-only sessions, never a plaintext persistence path.
    if (!storage) {
      if (mode === 'locked') throw Error(warning);
      unchanged();
      publish(next,'memory',memoryWarning);
      return get();
    }
    return initialized.then(async () => {
      if (!active()) return false;
      if (mode === 'locked') throw Error(warning);
      let bytes;
      try {
        if (await available(storage) && active()) bytes = await seal(storage,next);
      } catch { /* Report a generic error, never provider text containing input. */ }
      if (!active()) return false;
      if (!bytes) {
        unchanged();
        if (mode === 'encrypted') {
          if (auth.cookie !== next.cookie) throw Error('系统密钥不可用，原网易云登录已保留。请解锁密钥或先退出原登录。');
          publish(next,mode,'未能更新已保存的网易云资料，原加密登录已保留。');
        } else publish(next,'memory',memoryWarning);
      } else {
        replace(bytes);
        publish(next,'encrypted');
      }
      return get();
    });
  }
  return {prepare, get, save, clear, status:() => ({mode,warning})};
}

module.exports = {createNeteaseCredentials};
