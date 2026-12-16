import { useState } from 'react';
import { colorForAsset } from '../lib/aster';

const bundled = import.meta.glob<string>('../assets/tokens/*', { eager: true, import: 'default', query: '?url' });
const images = new Map(Object.entries(bundled).map(([path, url]) => [path.split('/').pop()!.split('.')[0], url]));

export default function Token({ symbol, size = 26 }: { symbol: string; size?: number }) {
  const name = symbol.replace(/^1000+/, '').toUpperCase();
  const [failed, setFailed] = useState<string>();
  const image = images.get(name);
  if (image && failed !== name) {
    return <img className="token" src={image} alt="" draggable={false} onError={() => setFailed(name)} width={size} height={size} />;
  }
  const color = colorForAsset(name);
  return (
    <span className="token inline-grid place-items-center font-bold" aria-hidden
      style={{ width: size, height: size, fontSize: size * 0.4, background: `${color}24`, color }}>
      {name.slice(0, 2)}
    </span>
  );
}