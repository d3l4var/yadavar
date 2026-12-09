/**
 * Prisma maps PostgreSQL BIGINT columns to JS BigInt, which JSON.stringify cannot
 * serialize. Registering a toJSON on BigInt.prototype makes every API response
 * serializable without per-endpoint mapping. Values here (file sizes) are far
 * below Number.MAX_SAFE_INTEGER, so narrowing to Number is lossless in practice.
 */
export function installBigIntSerializer(): void {
  const proto = BigInt.prototype as unknown as { toJSON?: () => number };
  if (!proto.toJSON) {
    Object.defineProperty(proto, 'toJSON', {
      value: function toJSON(this: bigint) {
        const asNumber = Number(this);
        return Number.isSafeInteger(asNumber) ? asNumber : this.toString();
      },
      writable: true,
      configurable: true,
    });
  }
}
