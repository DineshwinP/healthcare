import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa';
import { slh_dsa_sha2_128f } from '@noble/post-quantum/slh-dsa';
import type { PQCKeySignerPort, PQCSignatureEnvelope } from '@aarogyatwin/contracts';

const DEFAULT_MASTER_HEX = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

export class NoblePQCAdapter implements PQCKeySignerPort {
  private readonly txKeys: { publicKey: Uint8Array; secretKey: Uint8Array };
  private readonly archiveKeys: { publicKey: Uint8Array; secretKey: Uint8Array };
  private readonly masterKey: Buffer;
  private readonly keyVersion: string;

  constructor(options?: { seedHex?: string; masterKeyHex?: string; keyVersion?: string }) {
    const seedHex = options?.seedHex ?? process.env.PQC_DETERMINISTIC_SEED_HEX ?? DEFAULT_MASTER_HEX;
    const txSeed = createHash('sha256').update(`ml-dsa-65:${seedHex}`).digest();
    const archiveSeed = createHash('sha512').update(`slh-dsa:${seedHex}`).digest().subarray(0, 48);

    this.txKeys = ml_dsa65.keygen(txSeed);
    this.archiveKeys = slh_dsa_sha2_128f.keygen(archiveSeed);

    const masterHex = options?.masterKeyHex ?? process.env.KMS_LOCAL_MASTER_KEY_HEX ?? DEFAULT_MASTER_HEX;
    this.masterKey = Buffer.from(masterHex.slice(0, 64).padEnd(64, '0'), 'hex');
    this.keyVersion = options?.keyVersion ?? 'pqc-kms-v1';
  }

  async signTx(canonicalDigest: Uint8Array): Promise<{
    algorithm: 'ML-DSA-65';
    keyVersion: string;
    signatureB64: string;
  }> {
    const sig = ml_dsa65.sign(this.txKeys.secretKey, canonicalDigest);
    return {
      algorithm: 'ML-DSA-65',
      keyVersion: this.keyVersion,
      signatureB64: Buffer.from(sig).toString('base64'),
    };
  }

  async verifyTx(canonicalDigest: Uint8Array, envelope: PQCSignatureEnvelope): Promise<boolean> {
    if (envelope.algorithm !== 'ML-DSA-65') {
      return false;
    }
    try {
      const sig = Buffer.from(envelope.signatureB64, 'base64');
      return ml_dsa65.verify(this.txKeys.publicKey, canonicalDigest, sig);
    } catch {
      return false;
    }
  }

  async signArchive(canonicalDigest: Uint8Array): Promise<{
    algorithm: 'SLH-DSA-SHA2-128f';
    keyVersion: string;
    signatureB64: string;
  }> {
    const sig = slh_dsa_sha2_128f.sign(this.archiveKeys.secretKey, canonicalDigest);
    return {
      algorithm: 'SLH-DSA-SHA2-128f',
      keyVersion: this.keyVersion,
      signatureB64: Buffer.from(sig).toString('base64'),
    };
  }

  async verifyArchive(canonicalDigest: Uint8Array, envelope: PQCSignatureEnvelope): Promise<boolean> {
    if (envelope.algorithm !== 'SLH-DSA-SHA2-128f') {
      return false;
    }
    try {
      const sig = Buffer.from(envelope.signatureB64, 'base64');
      return slh_dsa_sha2_128f.verify(this.archiveKeys.publicKey, canonicalDigest, sig);
    } catch {
      return false;
    }
  }

  async wrapRecordDEK(plainDek: Uint8Array, contextAad: string): Promise<string> {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.masterKey, iv);
    cipher.setAAD(Buffer.from(contextAad, 'utf8'));
    const encrypted = Buffer.concat([cipher.update(plainDek), cipher.final()]);
    const tag = cipher.getAuthTag();
    return JSON.stringify({
      v: this.keyVersion,
      alg: 'AES-256-GCM',
      iv: iv.toString('base64'),
      ct: encrypted.toString('base64'),
      tag: tag.toString('base64'),
    });
  }

  async unwrapRecordDEK(wrappedDek: string, contextAad: string): Promise<Uint8Array> {
    const parsed = JSON.parse(wrappedDek) as { iv: string; ct: string; tag: string };
    const decipher = createDecipheriv('aes-256-gcm', this.masterKey, Buffer.from(parsed.iv, 'base64'));
    decipher.setAAD(Buffer.from(contextAad, 'utf8'));
    decipher.setAuthTag(Buffer.from(parsed.tag, 'base64'));
    const plain = Buffer.concat([decipher.update(Buffer.from(parsed.ct, 'base64')), decipher.final()]);
    return new Uint8Array(plain);
  }
}

export function encryptWithRecordDEK(plainBytes: Uint8Array, dek: Uint8Array, aad: string): Buffer {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(dek), iv);
  cipher.setAAD(Buffer.from(aad, 'utf8'));
  const ciphertext = Buffer.concat([cipher.update(plainBytes), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, ciphertext]);
}

export function decryptWithRecordDEK(blob: Uint8Array, dek: Uint8Array, aad: string): Buffer {
  const buf = Buffer.from(blob);
  const iv = buf.subarray(0, 12);
  const tag = buf.subarray(12, 28);
  const ciphertext = buf.subarray(28);
  const decipher = createDecipheriv('aes-256-gcm', Buffer.from(dek), iv);
  decipher.setAAD(Buffer.from(aad, 'utf8'));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}
