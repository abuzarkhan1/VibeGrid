export function SignatureHorizon() {
  return (
    <div className="vg-connections" aria-hidden="true">
      {["left", "right"].map((side) => (
        <svg key={side} viewBox="0 0 200 180" fill="none">
          <path
            d="M0 24H56Q76 24 76 44V74Q76 94 96 94H124Q144 94 144 114V180"
            stroke="currentColor"
            strokeWidth="1.25"
            opacity=".26"
          />
          <path
            d="M0 24H56Q76 24 76 44V74Q76 94 96 94H124Q144 94 144 114V180"
            className="vg-connection-pulse"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
            pathLength="100"
            strokeDasharray="4 112"
          />
          <g
            fill="var(--color-surface)"
            stroke="currentColor"
            strokeOpacity=".45"
          >
            <circle cx="56" cy="24" r="5" />
            <circle cx="124" cy="94" r="5" />
          </g>
        </svg>
      ))}
    </div>
  );
}
