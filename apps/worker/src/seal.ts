import { gcm } from "@noble/ciphers/aes.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, concatBytes, hexToBytes, randomBytes, utf8ToBytes } from "@noble/hashes/utils.js";

/** AES-256-GCM with a fresh nonce in front. Runs without waiting, so a ledger write stays in one step. */
export function seal(key: Uint8Array, text: string): Uint8Array {
  const nonce = randomBytes(12);
  return concatBytes(nonce, gcm(key, nonce).encrypt(utf8ToBytes(text)));
}
export function open(key: Uint8Array, sealed: Uint8Array): string {
  return new TextDecoder().decode(gcm(key, sealed.subarray(0, 12)).decrypt(sealed.subarray(12)));
}
export const newKey = () => randomBytes(32);
export const masterKey = (hex: string) => {
  if (!/^[0-9a-f]{64}$/i.test(hex ?? "")) throw new Error("MASTER_KEY must be 64 hex characters.");
  return hexToBytes(hex);
};
export const token = (bytes = 32) => bytesToHex(randomBytes(bytes));
export const hash = (text: string) => bytesToHex(sha256(utf8ToBytes(text)));
