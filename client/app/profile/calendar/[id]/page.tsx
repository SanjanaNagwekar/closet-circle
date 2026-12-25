import OwnerCalendar from './OwnerCalendar';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <OwnerCalendar id={id} />;
}
