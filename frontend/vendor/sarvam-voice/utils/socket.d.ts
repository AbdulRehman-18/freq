/**
 * WebSocket type that works in both browser and Node.js environments
 */
export type WebSocketType = {
    new (url: string, protocols?: string | string[] | any): any;
    readonly CONNECTING: number;
    readonly OPEN: number;
    readonly CLOSING: number;
    readonly CLOSED: number;
    prototype: {
        readyState: number;
        send(data: string | ArrayBuffer | Blob | ArrayBufferView): void;
        close(code?: number, reason?: string): void;
        addEventListener?(type: string, listener: (event: any) => void): void;
        on?(event: string, listener: (data: any) => void): void;
    };
};
/**
 * Get the appropriate WebSocket implementation based on the environment.
 * Uses native WebSocket in browsers and React Native, ws library in Node.js.
 *
 * Note: The 'browser' field in package.json maps 'ws' to false,
 * ensuring bundlers exclude ws from browser builds.
 */
export declare function getWebSocket(): WebSocketType;
