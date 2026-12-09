import type { WorkerChannel } from "../../src/workers/scheduler/hostScheduler.ts";

/** Run the laboratory's real protocol host during publication without a browser Worker. */
export function createWalkthroughWorkerChannel(
  createHost: (send: (message: unknown) => void) => {
    hello(): void;
    receive(message: unknown): Promise<void>;
    dispose(): void;
  },
): WorkerChannel {
  let receive: ((message: unknown) => void) | undefined;
  let fail: (() => void) | undefined;
  const host = createHost((message) => receive?.(structuredClone(message)));
  return {
    listen(onMessage, onError) {
      receive = onMessage;
      fail = onError;
      queueMicrotask(() => {
        if (receive === onMessage) host.hello();
      });
      return () => {
        receive = undefined;
        fail = undefined;
      };
    },
    send(message) {
      void host.receive(structuredClone(message)).catch(() => fail?.());
    },
    dispose() {
      receive = undefined;
      fail = undefined;
      host.dispose();
    },
  };
}
