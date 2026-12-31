import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname, isAbsolute } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as wait } from "node:timers/promises";

export const digest = (s: string) => createHash("sha256").update(s).digest("base64url");
export type StoredGrant = {
  account: string; token: string; refresh: string; expiresAt: number; generation: string;
};
type Pending = { state: string; verifier: string; browser: string; expiresAt: number };
export type Link = { pending?: Pending; grant?: StoredGrant; expired?: boolean; disconnected?: boolean };

// Host-only storage shared by workers on the same persistent volume. Lock one
// installation and client during refresh, never hold SQLite open across HTTP.
export function grantStore(file: string, key: string, binding: string) {
  const secret = Buffer.from(key, "base64");
  if (secret.length !== 32 || !isAbsolute(file)) throw Error("Invalid OAuth storage");
  const id = digest(binding);
  function use<T>(action: (db: DatabaseSync) => T) {
    mkdirSync(dirname(file), {recursive: true, mode: 0o700});
    const db = new DatabaseSync(file, {timeout: 2000, allowExtension: false});
    try {
      db.exec(`PRAGMA trusted_schema=OFF;
        CREATE TABLE IF NOT EXISTS oauth_links(
          id TEXT PRIMARY KEY, payload BLOB, lease TEXT, until INTEGER DEFAULT 0
        )`);
      return action(db);
    } finally { db.close(); }
  }
  function seal(link: Link) {
    const nonce = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", secret, nonce);
    cipher.setAAD(Buffer.from(id));
    return Buffer.concat([nonce, cipher.update(JSON.stringify(link)), cipher.final(), cipher.getAuthTag()]);
  }
  function read(): Link {
    const value = use(db => db.prepare("SELECT payload FROM oauth_links WHERE id=?").get(id)?.payload);
    if (!(value instanceof Uint8Array)) return {};
    const decipher = createDecipheriv("aes-256-gcm", secret, value.slice(0, 12));
    decipher.setAAD(Buffer.from(id));
    decipher.setAuthTag(value.slice(-16));
    return JSON.parse(Buffer.concat([decipher.update(value.slice(12, -16)), decipher.final()]).toString());
  }
  async function change<T>(update: (link: Link, commit: () => void) => Promise<T>) {
    const lease = randomUUID();
    const deadline = Date.now() + 12000;
    while (!use(db => db.prepare(`INSERT INTO oauth_links(id,lease,until) VALUES(?,?,?)
      ON CONFLICT(id) DO UPDATE SET lease=excluded.lease,until=excluded.until
      WHERE oauth_links.until<=?`).run(id, lease, Date.now() + 45000, Date.now()).changes)) {
      if (Date.now() >= deadline) throw Error("Authorization busy");
      await wait(60);
    }
    try {
      const link = read();
      const commit = () => {
        if (!use(db => db.prepare("UPDATE oauth_links SET payload=? WHERE id=? AND lease=? AND until>?")
          .run(seal(link), id, lease, Date.now()).changes)) throw Error("Authorization lease expired");
      };
      return await update(link, commit);
    } finally {
      use(db => db.prepare("UPDATE oauth_links SET lease=NULL,until=0 WHERE id=? AND lease=?").run(id, lease));
    }
  }
  return { read, change };
}
