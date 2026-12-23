import crypto from "node:crypto";
import { env } from "../config/env.js";

export interface EncryptedSecret {
  encryptedValue: string;
  iv: string;
  authTag: string;
  keyVersion: number;
}

function getKeyBuffer(keyHex: string = env.ENCRYPTION_MASTER_KEY): Buffer {
  const buf = Buffer.from(keyHex, "hex");
  if (buf.length !== 32) {
    throw new Error("ENCRYPTION_MASTER_KEY must be exactly 32 bytes (64 hex characters)");
  }
  return buf;
}

/**
 * Encrypts a secret value using AES-256-GCM with a unique random 12-byte IV.
 * Never reuse an IV with the same key. `keyVersion` enables zero-downtime key rotation.
 */
export function encryptSecret(
  plaintext: string,
  keyVersion = 1,
  keyHex?: string
): EncryptedSecret {
  const key = getKeyBuffer(keyHex);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);

  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return {
    encryptedValue: encrypted.toString("base64"),
    iv: iv.toString("base64"),
    authTag: authTag.toString("base64"),
    keyVersion,
  };
}

/**
 * Decrypts an AES-256-GCM secret strictly in memory right before container start.
 * Never return or log the decrypted value in API responses or build logs.
 */
export function decryptSecret(secret: EncryptedSecret, keyHex?: string): string {
  const key = getKeyBuffer(keyHex);
  const iv = Buffer.from(secret.iv, "base64");
  const authTag = Buffer.from(secret.authTag, "base64");
  const ciphertext = Buffer.from(secret.encryptedValue, "base64");

  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(authTag);

  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
}
