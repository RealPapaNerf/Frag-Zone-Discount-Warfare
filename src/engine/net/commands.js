/**
 * Screens can run faster than the simulation. On a 120 Hz phone every other
 * frame's command is replaced before a tick reads it, and a tap that only lasted
 * that one frame went with it. So a press that nobody has acted on yet is
 * carried into the command that replaces it.
 */
export function mergeCommand(waiting, next) {
  if (!waiting || waiting.taken) return next;
  return {
    ...next,
    weaponSlot: next.weaponSlot ?? waiting.weaponSlot ?? null,
    switchDelta: (next.switchDelta ?? 0) + (waiting.switchDelta ?? 0),
    jump: !!(next.jump || waiting.jump),
    fire: !!(next.fire || waiting.fire),
    reload: !!(next.reload || waiting.reload),
    use: !!(next.use || waiting.use),
  };
}

/** A tick has read this command: one-shot parts must not happen twice. */
export function markTaken(command) {
  command.weaponSlot = null;
  command.switchDelta = 0;
  command.taken = true;
}
