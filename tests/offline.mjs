import { Socket } from "node:net";

const connect = Socket.prototype.connect;
Socket.prototype.connect = function (...args) {
  const options = Array.isArray(args[0]) ? args[0][0] : args[0];
  if (options.host !== "127.0.0.1") throw new Error("Offline test attempted non-loopback socket");
  return connect.apply(this, args);
};
