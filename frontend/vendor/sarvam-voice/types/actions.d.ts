import { ClientMsgBase } from "./base";
import { ClientMsgType } from "./types";
import { CustomAppOverrides } from "./config";
/**
 * Client interaction start message
 * This is both the configuration object AND the message sent to start an interaction
 */
export interface ClientInteractionStartMsg extends ClientMsgBase, CustomAppOverrides {
    type: ClientMsgType.INTERACTION_START;
}
/**
 * Client interaction end message
 */
export interface ClientInteractionEndMsg extends ClientMsgBase {
    type: ClientMsgType.INTERACTION_END;
}
