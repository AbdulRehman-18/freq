/**
 * Custom error types for the Sarvam Conversation AI SDK
 */
/**
 * Base error class for SDK errors
 */
export declare class SDKError extends Error {
    /** Error code for programmatic handling */
    readonly code: string;
    /** HTTP status code if applicable */
    readonly statusCode?: number;
    constructor(message: string, code: string, statusCode?: number);
}
/**
 * Error thrown when the API rate limit is exceeded.
 *
 * @example
 * ```typescript
 * try {
 *   await agent.start();
 * } catch (err) {
 *   if (err instanceof RateLimitError) {
 *     console.log(`Rate limited. Retry after ${err.retryAfter} seconds`);
 *     // Optionally wait and retry
 *     await new Promise(resolve => setTimeout(resolve, err.retryAfter * 1000));
 *     await agent.start();
 *   }
 * }
 * ```
 */
export declare class RateLimitError extends SDKError {
    /** Number of seconds to wait before retrying (from Retry-After header) */
    readonly retryAfter: number;
    constructor(message: string, retryAfter?: number);
}
/**
 * Error thrown when authentication fails (invalid API key, etc.)
 */
export declare class AuthenticationError extends SDKError {
    constructor(message: string);
}
/**
 * Error thrown when the request is forbidden (insufficient permissions)
 */
export declare class ForbiddenError extends SDKError {
    constructor(message: string);
}
/**
 * Error thrown when a resource is not found
 */
export declare class NotFoundError extends SDKError {
    constructor(message: string);
}
/**
 * Error thrown when the server encounters an internal error
 */
export declare class ServerError extends SDKError {
    constructor(message: string, statusCode?: number);
}
