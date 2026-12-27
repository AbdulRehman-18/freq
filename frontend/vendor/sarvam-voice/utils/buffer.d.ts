/**
 * Decode base64 string to Uint8Array
 * Works in both browser, Node.js, and React Native
 */
export declare function base64ToUint8Array(base64: string): Uint8Array;
/**
 * Encode Uint8Array to base64 string
 * Works in both browser and Node.js
 */
export declare function uint8ArrayToBase64(bytes: Uint8Array | ArrayBuffer | Buffer): string;
