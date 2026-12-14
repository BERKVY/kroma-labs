"use client";
// #10 Error State Shake — horizontal spring shake + crimson border pulse.
import { useAnimate } from "framer-motion";
import { useEffect, useRef } from "react";

export function useShake<T extends HTMLElement>(pulse: number) {
  const [scope, animate] = useAnimate<T>();
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (!scope.current) return;
    animate(scope.current, { x: [0, -10, 9, -7, 5, -2, 0] }, { duration: 0.5, ease: "easeOut" });
    animate(
      scope.current,
      {
        boxShadow: [
          "0 0 0 0px rgba(220,38,38,0)",
          "0 0 0 2px rgba(220,38,38,0.85)",
          "0 0 0 6px rgba(220,38,38,0)",
        ],
      },
      { duration: 0.9, ease: "easeOut" },
    );
  }, [pulse, animate, scope]);
  return scope;
}
