/**
 * The bytes in a buffer of their own, for writing to the vault. Node's readFileSync puts a small
 * file inside a larger shared buffer, and a Node Buffer's slice() is only a view of it, so
 * `.slice().buffer` would hand over everything else in there too.
 */
export function ownBuffer(bytes: Uint8Array): ArrayBuffer {
  return new Uint8Array(bytes).buffer;
}
