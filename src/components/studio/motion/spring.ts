/** Shared spring — every micro-interaction in KROMA uses the same physics. */
export const SPRING = { type: "spring", stiffness: 420, damping: 32 } as const;
export const SPRING_SOFT = { type: "spring", stiffness: 260, damping: 30 } as const;
