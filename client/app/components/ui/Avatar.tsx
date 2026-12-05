// Initials on a soft tint picked from the name, so every member has a
// recognisable avatar without needing a photo.

const TINTS = [
  ['#e9eff9', '#1d345c'],
  ['#f7e3df', '#7a3e33'],
  ['#e6f1ea', '#22613e'],
  ['#efe4e1', '#675a5e'],
  ['#f3ecdc', '#6b4f12'],
  ['#ece7f6', '#4b3a80'],
];

function hash(value: string) {
  let result = 0;
  for (let index = 0; index < value.length; index += 1) result = (result * 31 + value.charCodeAt(index)) >>> 0;
  return result;
}

export function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}

export default function Avatar({
  name,
  size = 'md',
  seed,
}: {
  name: string;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  // Stable value (such as a public ID) so the colour doesn't change with edits.
  seed?: string;
}) {
  const [background, color] = TINTS[hash(seed || name) % TINTS.length];
  return (
    <span aria-hidden="true" className={`ui-avatar ui-avatar--${size}`} style={{ background, color }}>
      {initials(name)}
    </span>
  );
}
