import Icon, { type IconName } from './Icon';

export default function StatCard({ label, value, icon, note }: {
  label: string;
  value: React.ReactNode;
  icon?: IconName;
  note?: React.ReactNode;
}) {
  return (
    <div className="ui-stat">
      <div className="ui-stat__label">
        {icon ? <Icon name={icon} size={16} /> : null}
        {label}
      </div>
      <div className="ui-stat__value">{value}</div>
      {note ? <div className="ui-stat__note">{note}</div> : null}
    </div>
  );
}
