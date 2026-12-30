import { ObservationViewer } from './ObservationViewer';

interface ObservationPageProps {
  params: Promise<{ token: string }>;
}

export default async function ObservationTokenPage({ params }: ObservationPageProps) {
  const { token } = await params;
  return <ObservationViewer token={token} />;
}
