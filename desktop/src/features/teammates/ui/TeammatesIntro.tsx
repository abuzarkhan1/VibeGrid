import { useEffect, useMemo, useState } from "react";
import "../styles/teammates.css";
import { AnnouncementSheet } from "../../../app/announcements/AnnouncementSheet";
import { Mascot } from "../kit/Mascot";
import { useReducedMotion } from "../kit/useReducedMotion";
import type { TeammateProfile } from "../model/types";

export type IntroSlot = {
  readonly key: string;
  readonly x: number;
  readonly y: number;
  readonly delayMs: number;
  readonly center: boolean;
};

export function introRingPositions(radius = 80): readonly IntroSlot[] {
  const slots: IntroSlot[] = [];
  for (let i = 0; i < 6; i += 1) {
    const angle = (-90 + i * 60) * (Math.PI / 180);
    slots.push({
      key: `outer-${i}`,
      x: Math.round(Math.cos(angle) * radius * 100) / 100,
      y: Math.round(Math.sin(angle) * radius * 100) / 100,
      delayMs: i * 130,
      center: false,
    });
  }
  slots.push({ key: "lead", x: 0, y: 0, delayMs: 0, center: true });
  return slots;
}

const RING_COLORS = ["#2fb36b", "#8b5cf6", "#e5484d", "#d9a400", "#1a80fa", "#ff6b0d"] as const;
const RING_SHAPES = ["clover", "square", "hexagon", "star", "drop", "heart"] as const;

export function TeammatesIntro({
  main,
  specialists,
  onClose,
  onCreate,
}: {
  readonly main?: TeammateProfile;
  readonly specialists: readonly TeammateProfile[];
  readonly onClose: () => void;
  readonly onCreate: () => void;
}) {
  const reduced = useReducedMotion();
  const [happy, setHappy] = useState(reduced);
  useEffect(() => {
    if (reduced) {
      setHappy(true);
      return;
    }
    const timer = setTimeout(() => setHappy(true), 1800);
    return () => clearTimeout(timer);
  }, [reduced]);
  const slots = useMemo(() => introRingPositions(80), []);
  const ringProfiles = specialists.slice(0, 6);

  return (
    <div className="tm">
      <AnnouncementSheet
        presentation="feature"
        title="Meet Crew"
        description="Persistent teammates with their own roles, memory and workspaces. Lead coordinates them, and you stay in charge."
        hero={
          <div className="tm-intro-ring" aria-hidden>
            {slots.map((slot, index) => {
              const profile = slot.center
                ? undefined
                : ringProfiles[(index % Math.max(1, ringProfiles.length)) || 0];
              const shape = slot.center
                ? "vibegrid"
                : profile?.mascot.shape ?? RING_SHAPES[index % 6]!;
              const color = slot.center
                ? main?.mascot.color ?? "#2b2a30"
                : profile?.mascot.color ?? RING_COLORS[index % 6]!;
              return (
                <div
                  key={slot.key}
                  style={{
                    position: "absolute",
                    left: "calc(50% + " + slot.x + "px)",
                    top: "calc(50% + " + slot.y + "px)",
                    marginLeft: -31,
                    marginTop: -31,
                  }}
                >
                  <div
                    className="tm-intro-ring__mascot"
                    style={{
                      position: "relative",
                      left: 0,
                      top: 0,
                      margin: 0,
                      animationDelay: `${slot.delayMs}ms`,
                    }}
                  >
                    <Mascot
                      shape={slot.center && main ? main.mascot.shape : shape}
                      color={color}
                      main={slot.center || undefined}
                      kind={slot.center ? "main" : "specialist"}
                      size={slot.center ? 64 : 54}
                      mood={slot.center ? (happy ? "happy" : "idle") : "idle"}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        }
        details={
          <ul className="mt-1 space-y-1.5 text-[12.5px] text-content-muted">
            <li>Ask Lead from chat or hand work directly to a specialist.</li>
            <li>Parallel tasks run in isolated worktrees with live progress cards.</li>
            <li>Pull requests, merges and risky commands always ask for your approval.</li>
          </ul>
        }
        dismissLabel="Not now"
        confirmLabel="Meet your crew"
        onDismiss={onClose}
        onConfirm={() => {
          onClose();
          onCreate();
        }}
      />
    </div>
  );
}
