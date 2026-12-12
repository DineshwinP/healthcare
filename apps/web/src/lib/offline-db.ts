import { Dexie, type Table } from 'dexie';
import type { DoseOccurrenceRecord, EmergencyCardRecord } from './types';

interface CryptoKeyRecord {
  id: string;
  key: CryptoKey;
}

interface EncryptedCacheRecord {
  key: string;
  ivB64: string;
  ciphertextB64: string;
  lastSyncedAt: string;
}

export interface OfflineDoseActionRecord {
  clientActionId: string;
  occurrenceId: string;
  memberId: string;
  takenAt: string;
  createdAt: string;
}

class AarogyaOfflineDatabase extends Dexie {
  cryptoKeys!: Table<CryptoKeyRecord, string>;
  pillboxCache!: Table<EncryptedCacheRecord, string>;
  emergencyCards!: Table<EncryptedCacheRecord, string>;
  offlineDoseQueue!: Table<OfflineDoseActionRecord, string>;

  constructor() {
    super('AarogyaTwinOfflineDB');
    this.version(1).stores({
      cryptoKeys: 'id',
      pillboxCache: 'key, lastSyncedAt',
      emergencyCards: 'key, lastSyncedAt',
      offlineDoseQueue: 'clientActionId, memberId, occurrenceId, createdAt',
    });
  }
}

let dbInstance: AarogyaOfflineDatabase | null = null;

function getDb(): AarogyaOfflineDatabase | null {
  if (typeof window === 'undefined' || typeof indexedDB === 'undefined') {
    return null;
  }
  if (!dbInstance) {
    dbInstance = new AarogyaOfflineDatabase();
  }
  return dbInstance;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i] ?? 0);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function toArrayBuffer(view: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(view.byteLength);
  copy.set(view);
  return copy.buffer;
}

async function getOrCreateDeviceKey(db: AarogyaOfflineDatabase): Promise<CryptoKey> {
  const existing = await db.cryptoKeys.get('device-aes-gcm');
  if (existing) {
    return existing.key;
  }
  const generated = await window.crypto.subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
  await db.cryptoKeys.put({ id: 'device-aes-gcm', key: generated });
  return generated;
}

async function encryptJson<T>(db: AarogyaOfflineDatabase, payload: T): Promise<{ ivB64: string; ciphertextB64: string }> {
  const key = await getOrCreateDeviceKey(db);
  const iv = window.crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(JSON.stringify(payload));
  const encrypted = await window.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(iv) },
    key,
    toArrayBuffer(encoded),
  );
  return {
    ivB64: bytesToBase64(iv),
    ciphertextB64: bytesToBase64(new Uint8Array(encrypted)),
  };
}

async function decryptJson<T>(db: AarogyaOfflineDatabase, record: EncryptedCacheRecord): Promise<T | null> {
  try {
    const key = await getOrCreateDeviceKey(db);
    const iv = base64ToBytes(record.ivB64);
    const cipherBytes = base64ToBytes(record.ciphertextB64);
    const decrypted = await window.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: toArrayBuffer(iv) },
      key,
      toArrayBuffer(cipherBytes),
    );
    const text = new TextDecoder().decode(decrypted);
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

export async function saveEncryptedPillbox(
  memberId: string,
  occurrences: DoseOccurrenceRecord[],
  lastSyncedAt = new Date().toISOString(),
): Promise<string> {
  const db = getDb();
  if (!db || typeof window.crypto?.subtle === 'undefined') {
    return lastSyncedAt;
  }
  const encrypted = await encryptJson(db, occurrences);
  await db.pillboxCache.put({
    key: `pillbox:${memberId}`,
    ivB64: encrypted.ivB64,
    ciphertextB64: encrypted.ciphertextB64,
    lastSyncedAt,
  });
  return lastSyncedAt;
}

export async function loadEncryptedPillbox(
  memberId: string,
): Promise<{ occurrences: DoseOccurrenceRecord[]; lastSyncedAt: string } | null> {
  const db = getDb();
  if (!db || typeof window.crypto?.subtle === 'undefined') {
    return null;
  }
  const record = await db.pillboxCache.get(`pillbox:${memberId}`);
  if (!record) {
    return null;
  }
  const occurrences = await decryptJson<DoseOccurrenceRecord[]>(db, record);
  if (!occurrences) {
    return null;
  }
  return { occurrences, lastSyncedAt: record.lastSyncedAt };
}

export async function saveEncryptedEmergencyCard(
  token: string,
  card: EmergencyCardRecord,
  lastSyncedAt = new Date().toISOString(),
): Promise<string> {
  const db = getDb();
  if (!db || typeof window.crypto?.subtle === 'undefined') {
    return lastSyncedAt;
  }
  const encrypted = await encryptJson(db, card);
  await db.emergencyCards.put({
    key: `card:${token}`,
    ivB64: encrypted.ivB64,
    ciphertextB64: encrypted.ciphertextB64,
    lastSyncedAt,
  });
  return lastSyncedAt;
}

export async function loadEncryptedEmergencyCard(
  token: string,
): Promise<{ card: EmergencyCardRecord; lastSyncedAt: string } | null> {
  const db = getDb();
  if (!db || typeof window.crypto?.subtle === 'undefined') {
    return null;
  }
  const record = await db.emergencyCards.get(`card:${token}`);
  if (!record) {
    return null;
  }
  const card = await decryptJson<EmergencyCardRecord>(db, record);
  if (!card) {
    return null;
  }
  return { card, lastSyncedAt: record.lastSyncedAt };
}

export async function enqueueOfflineDoseConfirm(record: OfflineDoseActionRecord): Promise<void> {
  const db = getDb();
  if (!db) {
    return;
  }
  await db.offlineDoseQueue.put(record);
}

export async function listOfflineDoseConfirms(memberId: string): Promise<OfflineDoseActionRecord[]> {
  const db = getDb();
  if (!db) {
    return [];
  }
  return db.offlineDoseQueue.where('memberId').equals(memberId).toArray();
}

export async function removeOfflineDoseConfirm(clientActionId: string): Promise<void> {
  const db = getDb();
  if (!db) {
    return;
  }
  await db.offlineDoseQueue.delete(clientActionId);
}

export class OfflineCommerceBlockedError extends Error {
  constructor(actionLabel: string) {
    super(
      `Offline safety guard: "${actionLabel}" is disabled while offline. Live stock locks, 10-min checkout quotes, and payment confirmations require live connectivity.`,
    );
    this.name = 'OfflineCommerceBlockedError';
  }
}

export function assertOnlineForCommerceAction(isOnline: boolean, actionLabel: string): void {
  if (!isOnline) {
    throw new OfflineCommerceBlockedError(actionLabel);
  }
}
