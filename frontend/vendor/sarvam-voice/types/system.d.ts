import { ClientMsgBase, ServerMsgBase } from "./base";
import { ClientMsgType, ServerMsgType } from "./types";
/**
 * Server ping message for latency measurement
 */
export interface ServerPingMsg extends ServerMsgBase {
    type: ServerMsgType.PING;
    event_id: number;
}
/**
 * Client pong message - response to ping
 */
export interface ClientPongMsg extends ClientMsgBase {
    type: ClientMsgType.PONG;
    event_id: number;
}
