"use client";
// #14 Shimmer Text — metallic light sweep across status badges.
import { cn } from "@/lib/utils";

export function ShimmerText({ children, className }: { children: React.ReactNode; className?: string }) {
  return <span className={cn("kroma-shimmer-text", className)}>{children}</span>;
}
