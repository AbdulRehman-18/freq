import { ClientMsgBase, ServerMsgBase } from "./base";
import { ClientMsgType, MsgStatus, Role, ServerMsgType } from "./types";
/**
 * Server text message
 */
export interface ServerTextMsg extends ServerMsgBase {
    type: ServerMsgType.TEXT;
    text: string;
}
/**
 * Server text chunk message
 */
export interface ServerTextChunkMsg extends ServerMsgBase {
    type: ServerMsgType.TEXT_CHUNK;
    text: string;
    status: MsgStatus;
}
/**
 * Server transcript message - contains transcription of user or bot speech
 */
export interface ServerTranscriptMsg extends ServerMsgBase {
    type: ServerMsgType.TRANSCRIPTION;
    role: Role;
    content: string;
}
/**
 * Client text message
 */
export interface ClientTextMsg extends ClientMsgBase {
    type: ClientMsgType.TEXT;
    text: string;
}
/**
 * Client text chunk message
 */
export interface ClientTextChunkMsg extends ClientMsgBase {
    type: ClientMsgType.TEXT_CHUNK;
    text: string;
    status: MsgStatus;
}
/**
 * Union type for server text messages
 */
export type ServerTextMsgType = ServerTextChunkMsg | ServerTextMsg;
/**
 * Union type for client text messages
 */
export type ClientTextMsgType = ClientTextChunkMsg | ClientTextMsg;
