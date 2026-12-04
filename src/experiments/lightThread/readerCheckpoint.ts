/** Keep the accepted cross-paper pulse and observer when its reader view has been evicted. */
import { createReaderCheckpointBinding } from "../store/readerCheckpoint.ts";
import { LIGHT_THREAD_TAPE } from "./tape.ts";

export const LIGHT_THREAD_READER_CHECKPOINT = createReaderCheckpointBinding(LIGHT_THREAD_TAPE);
