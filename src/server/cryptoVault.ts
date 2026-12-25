import crypto from 'node:crypto';

export const KDF_ALGO_SCRYPT_V1 = 'scrypt-v1';
export const CIPHER_ALGO_AES_256_GCM = 'aes-256-gcm';
export const VAULT_FORMAT_VERSION = 1;
export const VAULT_KEY_ID_PRIMARY = 'vdek-v1';

export interface ScryptParams {
  N: number;
  r: number;
  p: number;
  dkLen: number;
  maxmem: number;
}

// Calibrated memory-hard scrypt parameters for desktop laptop hardware (~32MB RAM per derivation).
// Versioned & stored alongside every salt/verifier/envelope so future migrations can raise work factors safely.
export const DEFAULT_SCRYPT_PARAMS: ScryptParams = {
  N: 32768, // 2^15
  r: 8,
  p: 1,
  dkLen: 32,
  maxmem: 64 * 1024 * 1024,
};

export interface CredentialVerifierRecord {
  kdfAlgo: string;
  kdfParams: ScryptParams;
  saltB64: string;
  verifierB64: string;
}

export interface EncryptedBlobResult {
  formatVersion: number;
  keyId: string;
  cipherAlgo: string;
  nonceB64: string;
  tagB64: string;
  ciphertextB64: string;
}

export interface WrappedKeyEnvelope {
  id: 'primary_pin' | 'recovery_key';
  formatVersion: number;
  kdfAlgo: string;
  kdfParams: ScryptParams;
  saltB64: string;
  cipherAlgo: string;
  nonceB64: string;
  tagB64: string;
  ciphertextB64: string;
  aadVersion: number;
}

/**
 * Best-effort buffer erasure for sensitive key material in Node.js heap.
 * Note: JavaScript GC and OS memory paging do not guarantee physical RAM zeroization;
 * this limitation is explicitly documented.
 */
export function zeroBuffer(buf: Buffer | null | undefined): void {
  if (buf && Buffer.isBuffer(buf)) {
    buf.fill(0);
  }
}

/**
 * Unambiguous canonical Associated Authenticated Data (AAD) encoding.
 * Binds format version, record type, and record identifier to prevent cross-record ciphertext substitution.
 */
export function buildCanonicalAad(recordType: string, recordId: string, formatVersion = VAULT_FORMAT_VERSION): Buffer {
  const canonical = JSON.stringify({
    app: 'procurator',
    v: formatVersion,
    type: recordType,
    id: recordId,
  });
  return Buffer.from(canonical, 'utf8');
}

/**
 * Combines PIN and optional Vault Passphrase with unambiguous length-prefixed framing
 * and domain separation so verifier derivation and key-wrapping derivation never collide.
 */
function buildDomainSeparatedSecret(domain: string, secret: string, optionalPassphrase?: string): Buffer {
  const pass = optionalPassphrase || '';
  const parts = [
    Buffer.from(`procurator:v1:${domain}:`, 'utf8'),
    Buffer.from(`${Buffer.byteLength(secret, 'utf8')}:`, 'utf8'),
    Buffer.from(secret, 'utf8'),
    Buffer.from(`|${Buffer.byteLength(pass, 'utf8')}:`, 'utf8'),
    Buffer.from(pass, 'utf8'),
  ];
  return Buffer.concat(parts);
}

/**
 * Asynchronous memory-hard scrypt key derivation (never blocks the Node event loop).
 */
export function deriveScryptKey(
  domain: string,
  secret: string,
  salt: Buffer,
  params: ScryptParams = DEFAULT_SCRYPT_PARAMS,
  optionalPassphrase?: string
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const input = buildDomainSeparatedSecret(domain, secret, optionalPassphrase);
    crypto.scrypt(
      input,
      salt,
      params.dkLen,
      {
        N: params.N,
        r: params.r,
        p: params.p,
        maxmem: params.maxmem || 64 * 1024 * 1024,
      },
      (err, derivedKey) => {
        zeroBuffer(input);
        if (err) return reject(err);
        resolve(derivedKey);
      }
    );
  });
}

export async function createCredentialVerifier(
  domain: 'app-pin-verifier' | 'vault-pin-verifier' | 'app-recovery-verifier' | 'vault-recovery-verifier',
  secret: string,
  optionalPassphrase?: string,
  params: ScryptParams = DEFAULT_SCRYPT_PARAMS
): Promise<CredentialVerifierRecord> {
  const salt = crypto.randomBytes(16);
  const derived = await deriveScryptKey(domain, secret, salt, params, optionalPassphrase);
  try {
    return {
      kdfAlgo: KDF_ALGO_SCRYPT_V1,
      kdfParams: { ...params },
      saltB64: salt.toString('base64'),
      verifierB64: derived.toString('base64'),
    };
  } finally {
    zeroBuffer(derived);
  }
}

export async function verifyCredentialSecret(
  domain: 'app-pin-verifier' | 'vault-pin-verifier' | 'app-recovery-verifier' | 'vault-recovery-verifier',
  candidateSecret: string,
  record: CredentialVerifierRecord,
  optionalPassphrase?: string
): Promise<boolean> {
  if (record.kdfAlgo !== KDF_ALGO_SCRYPT_V1) {
    throw new Error(`Unsupported KDF algorithm: ${record.kdfAlgo}`);
  }
  const salt = Buffer.from(record.saltB64, 'base64');
  const expected = Buffer.from(record.verifierB64, 'base64');
  const candidate = await deriveScryptKey(domain, candidateSecret, salt, record.kdfParams, optionalPassphrase);
  try {
    if (candidate.length !== expected.length) return false;
    return crypto.timingSafeEqual(candidate, expected);
  } finally {
    zeroBuffer(candidate);
  }
}

/**
 * Generates a fresh 256-bit random Vault Data Encryption Key (VDEK).
 */
export function generateVaultDataKey(): Buffer {
  return crypto.randomBytes(32);
}

/**
 * Generates a 256-bit cryptographically random high-entropy Recovery Key
 * formatted as 8 hyphen-separated 8-hex-char groups (64 hex chars = 256 bits).
 */
export function generateRecoveryKey(): string {
  const rawHex = crypto.randomBytes(32).toString('hex').toUpperCase();
  const groups: string[] = [];
  for (let i = 0; i < rawHex.length; i += 8) {
    groups.push(rawHex.slice(i, i + 8));
  }
  return groups.join('-');
}

export function normalizeRecoveryKey(input: string): string {
  return input.trim().toUpperCase().replace(/[^0-9A-F]/g, '');
}

export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

/**
 * Authenticated AES-256-GCM encryption with unique 96-bit CSPRNG nonce and canonical AAD.
 */
export function encryptBytesWithKey(
  key: Buffer,
  plaintext: Buffer,
  recordType: string,
  recordId: string,
  formatVersion = VAULT_FORMAT_VERSION,
  keyId = VAULT_KEY_ID_PRIMARY
): EncryptedBlobResult {
  if (key.length !== 32) {
    throw new Error('AES-256-GCM requires a 32-byte key');
  }
  const nonce = crypto.randomBytes(12); // 96-bit unique GCM nonce
  const aad = buildCanonicalAad(recordType, recordId, formatVersion);
  const cipher = crypto.createCipheriv(CIPHER_ALGO_AES_256_GCM, key, nonce, { authTagLength: 16 });
  cipher.setAAD(aad);
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    formatVersion,
    keyId,
    cipherAlgo: CIPHER_ALGO_AES_256_GCM,
    nonceB64: nonce.toString('base64'),
    tagB64: tag.toString('base64'),
    ciphertextB64: encrypted.toString('base64'),
  };
}

/**
 * Authenticated AES-256-GCM decryption. Fails closed on wrong key, tampered ciphertext,
 * tampered tag, tampered nonce, or mismatched AAD (recordId / recordType / version).
 */
export function decryptBytesWithKey(
  key: Buffer,
  envelope: {
    nonceB64: string;
    tagB64: string;
    ciphertextB64: string;
    formatVersion?: number;
  },
  recordType: string,
  recordId: string
): Buffer {
  if (key.length !== 32) {
    throw new Error('AES-256-GCM requires a 32-byte key');
  }
  const formatVersion = envelope.formatVersion ?? VAULT_FORMAT_VERSION;
  const nonce = Buffer.from(envelope.nonceB64, 'base64');
  const tag = Buffer.from(envelope.tagB64, 'base64');
  const ciphertext = Buffer.from(envelope.ciphertextB64, 'base64');
  if (nonce.length !== 12 || tag.length !== 16) {
    throw new Error('DECRYPTION_FAILED: Invalid cryptographic envelope framing');
  }
  const aad = buildCanonicalAad(recordType, recordId, formatVersion);
  const decipher = crypto.createDecipheriv(CIPHER_ALGO_AES_256_GCM, key, nonce, { authTagLength: 16 });
  decipher.setAAD(aad);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

export function encryptJsonWithKey(
  key: Buffer,
  payload: unknown,
  recordType: string,
  recordId: string
): EncryptedBlobResult {
  const bytes = Buffer.from(JSON.stringify(payload), 'utf8');
  try {
    return encryptBytesWithKey(key, bytes, recordType, recordId);
  } finally {
    zeroBuffer(bytes);
  }
}

export function decryptJsonWithKey<T>(
  key: Buffer,
  envelope: {
    nonceB64: string;
    tagB64: string;
    ciphertextB64: string;
    formatVersion?: number;
  },
  recordType: string,
  recordId: string
): T {
  const plain = decryptBytesWithKey(key, envelope, recordType, recordId);
  try {
    return JSON.parse(plain.toString('utf8')) as T;
  } finally {
    zeroBuffer(plain);
  }
}

/**
 * Wraps the random 256-bit Vault Data Encryption Key (VDEK) using a PIN (+ optional passphrase)
 * or a high-entropy Recovery Key via domain-separated scrypt + AES-256-GCM.
 */
export async function wrapVaultDataKey(
  envelopeId: 'primary_pin' | 'recovery_key',
  vdek: Buffer,
  wrappingSecret: string,
  optionalPassphrase?: string,
  params: ScryptParams = DEFAULT_SCRYPT_PARAMS
): Promise<WrappedKeyEnvelope> {
  const salt = crypto.randomBytes(16);
  const domain = envelopeId === 'primary_pin' ? 'vault-key-wrap' : 'recovery-key-wrap';
  const normalizedSecret =
    envelopeId === 'recovery_key' ? normalizeRecoveryKey(wrappingSecret) : wrappingSecret;
  const kek = await deriveScryptKey(domain, normalizedSecret, salt, params, optionalPassphrase);
  try {
    const wrapped = encryptBytesWithKey(kek, vdek, 'vault-key-envelope', envelopeId, VAULT_FORMAT_VERSION);
    return {
      id: envelopeId,
      formatVersion: VAULT_FORMAT_VERSION,
      kdfAlgo: KDF_ALGO_SCRYPT_V1,
      kdfParams: { ...params },
      saltB64: salt.toString('base64'),
      cipherAlgo: CIPHER_ALGO_AES_256_GCM,
      nonceB64: wrapped.nonceB64,
      tagB64: wrapped.tagB64,
      ciphertextB64: wrapped.ciphertextB64,
      aadVersion: VAULT_FORMAT_VERSION,
    };
  } finally {
    zeroBuffer(kek);
  }
}

export async function unwrapVaultDataKey(
  envelope: WrappedKeyEnvelope,
  wrappingSecret: string,
  optionalPassphrase?: string
): Promise<Buffer> {
  if (envelope.kdfAlgo !== KDF_ALGO_SCRYPT_V1) {
    throw new Error(`Unsupported envelope KDF: ${envelope.kdfAlgo}`);
  }
  const salt = Buffer.from(envelope.saltB64, 'base64');
  const domain = envelope.id === 'primary_pin' ? 'vault-key-wrap' : 'recovery-key-wrap';
  const normalizedSecret =
    envelope.id === 'recovery_key' ? normalizeRecoveryKey(wrappingSecret) : wrappingSecret;
  const kek = await deriveScryptKey(domain, normalizedSecret, salt, envelope.kdfParams, optionalPassphrase);
  try {
    const vdek = decryptBytesWithKey(
      kek,
      {
        nonceB64: envelope.nonceB64,
        tagB64: envelope.tagB64,
        ciphertextB64: envelope.ciphertextB64,
        formatVersion: envelope.aadVersion || envelope.formatVersion,
      },
      'vault-key-envelope',
      envelope.id
    );
    if (vdek.length !== 32) {
      zeroBuffer(vdek);
      throw new Error('DECRYPTION_FAILED: Unwrapped vault key has invalid length');
    }
    return vdek;
  } finally {
    zeroBuffer(kek);
  }
}
