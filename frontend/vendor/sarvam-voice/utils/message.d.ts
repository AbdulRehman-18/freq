import { ClientInteractionStartMsg, ClientMsg, InteractionConfig, ServerMsg } from "../types";
/**
 * Create an interaction start message from InteractionConfig
 */
export declare function createStartInteractionMessageFromConfig(config: InteractionConfig): ClientInteractionStartMsg;
/**
 * Parse a server message from a raw JSON-like object
 */
export declare function parseServerMessage(data: any): ServerMsg;
/**
 * Parse a client message from a raw JSON-like object
 */
export declare function parseClientMessage(data: any): ClientMsg;
