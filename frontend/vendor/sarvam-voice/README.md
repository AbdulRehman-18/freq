# Sarvam Voice Agents browser SDK subset
Original public npm release @sarvam/voice-agents-sdk 0.0.42, MIT copyright Sarvam AI.
Registry integrity: sha512-j+5Y+FQiCiVQyUs1HZ9c26FkHtm3lThSEezZ44zAIYWfnS2U6YKH7uDqYsGMNfT0kUfnoDp13SUjtrVJTzDynw==
Source: https://www.npmjs.com/package/@sarvam/voice-agents-sdk
Preserved ConversationAgent, typed voice/text/socket protocol, audio queue, types and utilities from the published dist. No native binaries, development dependencies or install scripts.
FREQ-only changes: remove console data logs and unavailable source-map references; abort signed URL fetch on stop, guard post-stop startup, clear queue/intervals, close socket before media cleanup, clean on network close, bound client socket buffer, negotiate the short-lived FREQ socket capability as a subprotocol rather than as a logged URL. The custom FREQ AudioInterface handles an explicitly granted mic with a same-origin worklet. The SDK connects only to our authenticated relay, not with a client provider key; the relay owns the actual fixed Sarvam connection and budget. See LICENSE.txt.
