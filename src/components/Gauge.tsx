/** Halvcirkel-gauge til Fear & Greed-indekse (0–100). Bruges af både krypto og aktier. */
export default function Gauge({ value, label }: { value: number; label: string }) {
  const segments = ['#ff5a63', '#ff9451', '#ffd054', '#adc957', '#24ce95'];
  const angle = (index: number) => Math.PI * index / 100;
  const point = (i: number) => `${88 - 72 * Math.cos(angle(i))} ${84 - 72 * Math.sin(angle(i))}`;
  return (
    <div className="mood-gauge" aria-label={`${value} af 100, ${label}`}>
      <svg viewBox="0 0 176 95" role="img" aria-hidden="true">
        {segments.map((color, i) => <path key={color} d={`M${point(i * 20 + 1)} A72 72 0 0 1 ${point(i * 20 + 19)}`}
          stroke={color} strokeWidth="11.5" fill="none" />)}
        <g className="gauge-needle" style={{ transform: `rotate(${1.8 * value}deg)` }}>
          <circle cx="16" cy="84" r="8.5" fill="#11151e" />
          <circle cx="16" cy="84" r="6.6" fill="white" />
        </g>
      </svg>
      <strong>{value}</strong>
      <span style={{ color: value < 25 ? segments[0] : value < 46 ? segments[1] : value <= 54 ? segments[2] : segments[4] }}>{label}</span>
    </div>
  );
}
