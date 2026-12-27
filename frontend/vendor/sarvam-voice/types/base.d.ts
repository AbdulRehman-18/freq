import { ClientMsgType, MsgOrigin, ServerMsgType } from "./types";
/**
 * Base class for all messages
 */
export interface MsgBase {
    timestamp: number;
}
/**
 * Base class for all client messages
 */
export interface ClientMsgBase extends MsgBase {
    origin: MsgOrigin.CLIENT;
    type: ClientMsgType;
}
/**
 * Base class for all server messages
 */
export interface ServerMsgBase extends MsgBase {
    origin: MsgOrigin.SERVER;
    type: ServerMsgType;
}
