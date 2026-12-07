import { onError } from '@orpc/server'
import { RPCHandler } from '@orpc/server/message-port'
import { workerRouter } from './worker-router'

const handler = new RPCHandler(workerRouter, {
  interceptors: [onError(console.error)],
})

handler.upgrade(globalThis.self as unknown as MessagePort)
