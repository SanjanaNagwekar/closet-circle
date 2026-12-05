import Link from 'next/link';

interface EmptyStateProps {
  title: string;
  description?: React.ReactNode;
  icon?: React.ReactNode;
  action?: { label: string; href: string } | { label: string; onClick: () => void };
}

function DefaultIcon() {
  return (
    <svg aria-hidden="true" fill="none" height="28" stroke="currentColor" strokeWidth="1.5" viewBox="0 0 24 24" width="28">
      <path d="M12 3.5c-1.4 0-2.5 1-2.5 2.3 0 .8.4 1.4 1.1 1.8L12 8.4" strokeLinecap="round" />
      <path d="m12 8.4-8.3 6.2A1.6 1.6 0 0 0 4.7 17.5h14.6a1.6 1.6 0 0 0 1-2.9L12 8.4Z" strokeLinejoin="round" />
    </svg>
  );
}

export default function EmptyState({ title, description, icon, action }: EmptyStateProps) {
  return (
    <div className="ui-empty-state">
      <div className="ui-empty-state__icon">{icon ?? <DefaultIcon />}</div>
      <h2 className="ui-empty-state__title">{title}</h2>
      {description ? <p className="ui-empty-state__description">{description}</p> : null}
      {action ? (
        'href' in action ? (
          <Link className="ui-button ui-button--primary" href={action.href}>{action.label}</Link>
        ) : (
          <button className="ui-button ui-button--primary" onClick={action.onClick} type="button">
            {action.label}
          </button>
        )
      ) : null}
    </div>
  );
}
