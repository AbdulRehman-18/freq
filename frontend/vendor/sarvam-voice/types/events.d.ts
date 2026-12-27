import { ServerMsgBase } from "./base";
import { ServerMsgType } from "./types";
import { CustomAppOverrides } from "./config";
/**
 * Base class for all server events
 */
export interface ServerEventBase extends ServerMsgBase {
}
/**
 * User interrupt event - signals that the user interrupted the agent
 */
export interface ServerUserInterruptEvent extends ServerEventBase {
    type: ServerMsgType.USER_INTERRUPT;
}
/**
 * Interaction end event - conversation session has ended
 */
export interface ServerInteractionEndEvent extends ServerEventBase {
    type: ServerMsgType.INTERACTION_END;
}
/**
 * Interaction connected event - conversation session has started
 */
export interface ServerInteractionConnectedEvent extends ServerEventBase, CustomAppOverrides {
    type: ServerMsgType.INTERACTION_CONNECTED;
    reference_id: string;
    interaction_id: string;
}
