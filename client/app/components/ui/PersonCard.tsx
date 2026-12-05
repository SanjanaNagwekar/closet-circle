import Link from 'next/link';

import Avatar from './Avatar';
import Icon from './Icon';

export default function PersonCard({ publicId, name, hint = 'View closet' }: {
  publicId: string;
  name: string;
  hint?: string;
}) {
  return (
    <Link className="person-card" href={`/profile/${publicId}`}>
      <Avatar name={name} seed={publicId} />
      <div>
        <div className="person-card__name">{name}</div>
        <div className="person-card__hint">{hint}</div>
      </div>
      <Icon name="arrow-right" size={18} />
    </Link>
  );
}
