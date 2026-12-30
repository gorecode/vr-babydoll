export type WorldActionKind = 'exit-door' | 'tuck' | 'drawing' | 'radio' | 'note' | 'pups';

export interface WorldActionFlags {
  asleep: boolean;
  xrActive: boolean;
  epilogue: boolean;
  nearDoor: boolean;
  aimsDoor: boolean;
  inCradle: boolean;
  nearCradle: boolean;
  aimsBlanket: boolean;
  hoverDrawing: boolean;
  hoverRadio: boolean;
  hoverNote: boolean;
  pupsTarget: boolean;
}

/**
 * Single priority table for all input paths (mouse, touch, XR ray/pinch, E).
 * Asleep: door exit first, then tuck; awake: lore objects before Pups.
 */
export function resolveWorldAction(flags: WorldActionFlags): WorldActionKind | null {
  if (flags.asleep) {
    if ((flags.epilogue || flags.xrActive) && flags.nearDoor && flags.aimsDoor) return 'exit-door';
    if (flags.inCradle && flags.nearCradle && flags.aimsBlanket) return 'tuck';
    return null;
  }
  if (flags.hoverDrawing) return 'drawing';
  if (flags.hoverRadio) return 'radio';
  if (flags.hoverNote) return 'note';
  if (flags.pupsTarget) return 'pups';
  return null;
}

export interface ActionHintContext {
  covered?: boolean;
  radioPlaying?: boolean;
}

/** Short world-space hint for the XR menu panel. */
export function actionHint(action: WorldActionKind | null, ctx: ActionHintContext = {}): string {
  switch (action) {
    case 'exit-door':
      return 'Курок — выйти из подвала';
    case 'tuck':
      return ctx.covered ? 'Курок — поправить одеяло' : 'Курок — укрыть Пупса одеялом';
    case 'drawing':
      return 'Курок — рассмотреть рисунок';
    case 'radio':
      return ctx.radioPlaying ? 'Курок — остановить запись' : 'Курок — включить запись';
    case 'note':
      return 'Курок — прочитать записку';
    case 'pups':
      return 'Курок — взять Пупса';
    default:
      return '';
  }
}
