export interface HealthStatus {
  status: 'ok' | 'degraded';
  database: 'up' | 'down';
  timestampUtc: string;
}

export function getApiBaseUrl(): string {
  return process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:8080/api/v1';
}

export async function fetchApiHealth(): Promise<HealthStatus> {
  const res = await fetch(`${getApiBaseUrl()}/health`, {
    cache: 'no-store',
  });
  if (!res.ok) {
    throw new Error(`Error al consultar health (${res.status})`);
  }
  return (await res.json()) as HealthStatus;
}
