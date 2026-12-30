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
  /** Tracked hands close/pinch instead of pressing a controller trigger. */
  hands?: boolean;
}

/** Short world-space hint for the XR menu panel. */
export function actionHint(action: WorldActionKind | null, ctx: ActionHintContext = {}): string {
  const prefix = ctx.hands ? 'Щипок' : 'Курок';
  switch (action) {
    case 'exit-door':
      return `${prefix} — выйти из подвала`;
    case 'tuck':
      return `${prefix} — ${ctx.covered ? 'поправить одеяло' : 'укрыть Пупса одеялом'}`;
    case 'drawing':
      return `${prefix} — рассмотреть рисунок`;
    case 'radio':
      return `${prefix} — ${ctx.radioPlaying ? 'остановить запись' : 'включить запись'}`;
    case 'note':
      return `${prefix} — прочитать записку`;
    case 'pups':
      return `${prefix} — взять Пупса`;
    default:
      return '';
  }
}
