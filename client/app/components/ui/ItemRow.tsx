import Image from 'next/image';
import Link from 'next/link';

import Icon from './Icon';

interface ItemRowProps {
  title: string;
  // Makes the title a link, for example to the item page.
  href?: string;
  image?: string;
  // Small line above the title, such as the other person's name.
  overline?: React.ReactNode;
  // Lines under the title: dates, price breakdown.
  details?: React.ReactNode;
  badge?: React.ReactNode;
  // Right-hand column: a price or total.
  amount?: React.ReactNode;
  amountNote?: React.ReactNode;
  // Buttons along the bottom.
  actions?: React.ReactNode;
}

// The one row layout for anything that is "an item plus its status": cart
// items, orders, sales, and rental requests.
export default function ItemRow({ title, href, image, overline, details, badge, amount, amountNote, actions }: ItemRowProps) {
  return (
    <article className="ui-item-row">
      <div className="ui-item-row__media">
        {image ? (
          <Image alt="" height={192} src={image} unoptimized width={192} />
        ) : (
          <span className="ui-item-row__placeholder"><Icon name="tag" size={22} /></span>
        )}
      </div>
      <div className="ui-item-row__body">
        <div className="ui-item-row__heading">
          <div>
            {overline ? <p className="ui-item-row__overline">{overline}</p> : null}
            <h3 className="ui-item-row__title">{href ? <Link href={href}>{title}</Link> : title}</h3>
          </div>
          {badge}
        </div>
        {details ? <div className="ui-item-row__details">{details}</div> : null}
        {actions ? <div className="ui-item-row__actions">{actions}</div> : null}
      </div>
      {amount !== undefined ? (
        <div className="ui-item-row__amount">
          <strong>{amount}</strong>
          {amountNote ? <span>{amountNote}</span> : null}
        </div>
      ) : null}
    </article>
  );
}
