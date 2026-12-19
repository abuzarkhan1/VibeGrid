import { useState, type CSSProperties } from "react";
import { useTurnCelebration } from "./turnCelebration";

const CELEBRATE_MS = 3200;
const SPARKLE_COUNT = 18;
const STAR_PATH =
  "M12 0C12.9 6.6 17.4 11.1 24 12C17.4 12.9 12.9 17.4 12 24C11.1 17.4 6.6 12.9 0 12C6.6 11.1 11.1 6.6 12 0Z";

type Sparkle = {
  star: boolean;
  x: number;
  size: number;
  delay: number;
  duration: number;
  drift: number;
  spin: number;
};

function makeSparkles(): Sparkle[] {
  return Array.from({ length: SPARKLE_COUNT }, (_, i) => {
    const star = i % 3 !== 2;
    return {
      star,
      x: Math.min(96, Math.max(4, ((i + Math.random()) / SPARKLE_COUNT) * 100)),
      size: star ? 7 + Math.random() * 6 : 2.5 + Math.random() * 2,
      delay: 150 + Math.random() * 950,
      duration: 1200 + Math.random() * 800,
      drift: (Math.random() - 0.5) * 28,
      spin: (Math.random() < 0.5 ? -1 : 1) * (90 + Math.random() * 120),
    };
  }).sort(() => Math.random() - 0.5);
}

export function VibeGridSparkles({
  blockId,
  startedAt,
}: {
  blockId: string;
  startedAt?: number;
}) {
  const active = useTurnCelebration(blockId, startedAt, CELEBRATE_MS);
  const [sparkles] = useState(makeSparkles);

  if (!active) return null;
  return (
    <span aria-hidden className="vibegrid-sparkles">
      {sparkles.map((sparkle, index) => (
        <span
          key={index}
          className="vibegrid-sparkle"
          style={
            {
              "--x": `${sparkle.x}%`,
              "--size": `${sparkle.size}px`,
              "--delay": `${sparkle.delay}ms`,
              "--duration": `${sparkle.duration}ms`,
              "--drift": `${sparkle.drift}px`,
              "--spin": `${sparkle.spin}deg`,
            } as CSSProperties
          }
        >
          {sparkle.star ? (
            <svg viewBox="0 0 24 24" className="vibegrid-sparkle-glyph">
              <path d={STAR_PATH} fill="currentColor" />
            </svg>
          ) : (
            <span className="vibegrid-sparkle-glyph vibegrid-sparkle-ember" />
          )}
        </span>
      ))}
    </span>
  );
}
